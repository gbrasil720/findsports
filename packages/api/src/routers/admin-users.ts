import { auth } from '@findsports_oficial/auth'
import { emailCategoryExhausted } from '@findsports_oficial/auth/email-budget'
import { createEmailChangeNotice } from '@findsports_oficial/auth/email-change-notice'
import { QUICK_REQUEST } from '@findsports_oficial/auth/stripe-checkout'
import { stripeClient } from '@findsports_oficial/auth/stripe-client'
import { sendEmail } from '@findsports_oficial/auth/verification-email'
import {
  and,
  count,
  db,
  desc,
  eq,
  gte,
  isNull,
  or,
  sql
} from '@findsports_oficial/db'
import {
  type AdminActionKind,
  recordAdminAction
} from '@findsports_oficial/db/admin-action'
import { onboardingTimeline } from '@findsports_oficial/db/onboarding-steps'
import { attendance } from '@findsports_oficial/db/schema/attendance'
import { session, user } from '@findsports_oficial/db/schema/auth'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import {
  bar,
  subscription,
  userFavoriteBars
} from '@findsports_oficial/db/schema/platform'
import { barRating } from '@findsports_oficial/db/schema/rating'
import { env } from '@findsports_oficial/env/server'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import { getCurrentPlan } from '../lib/current-plan'
import { escapeLike } from '../lib/escape-like'
import { pgField } from '../lib/reservation-validation'
import { visit } from '../lib/visits'

const LIMIT = 50

/** Onboarding sem avançar há um dia ou mais conta como parado. */
const STALLED_AFTER_MS = 24 * 60 * 60 * 1000

/**
 * Torcedor ou bar sem o onboarding concluído e sem mexer nele há um dia. A
 * hora é a do último passo gravado, senão a da conta (quem parou antes da
 * coluna). `created_at` é UTC sem fuso.
 */
const stalledSql = (now: Date) =>
  sql<boolean>`(NOT ${user.onboardingCompleted} AND ${user.role} IN ('fan', 'pub') AND coalesce((${user.onboardingProgress}->>'at')::timestamptz, ${user.createdAt} AT TIME ZONE 'UTC') < ${new Date(now.getTime() - STALLED_AFTER_MS).toISOString()}::timestamptz)`

const userIdInput = z.object({ userId: z.string().min(1).max(255) })

/**
 * Destinos dos links, os mesmos que o app manda: o reenvio de
 * `/verify-email` e o pedido de `/forgot-password`. Sem eles o better-auth
 * leva quem clica para `/`.
 */
const VERIFY_CALLBACK = '/verify-email?confirmed=1'
const RESET_REDIRECT = '/reset-password'
const UNIQUE_VIOLATION = '23505'

const emailTaken = (name: string | null) =>
  new TRPCError({
    code: 'CONFLICT',
    message: name
      ? `Esse e-mail já é de outra conta (${name}). Uma conta por e-mail.`
      : 'Esse e-mail já é de outra conta. Uma conta por e-mail.'
  })

async function findTarget(userId: string) {
  const [target] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified
    })
    .from(user)
    .where(eq(user.id, userId))
  if (!target) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Essa pessoa não existe.'
    })
  }
  return target
}

/**
 * WEB-392: e-mail que o admin manda em nome da pessoa. Pelo `auth.api`, que
 * não passa pelo Turnstile nem pelo rate limit do HTTP. O registro e o pedido
 * ficam na mesma transação: se o better-auth recusar o pedido, nada é escrito.
 * O envio em si sai em segundo plano (`backgroundTasks`), e a falha da API de e-mail
 * fica só no log — por isso o Grimório e a tela dizem "pediu", não "enviou".
 */
async function sendOnBehalf(
  kind: AdminActionKind,
  actor: { id: string; name: string },
  target: { id: string; email: string },
  category: 'verify' | 'reset',
  send: () => Promise<unknown>
) {
  // O better-auth engole a recusa do orçamento de e-mail e responde 200: o
  // admin precisa saber antes que o e-mail não sairia.
  if (await emailCategoryExhausted(category)) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: `A cota de e-mails de ${category === 'verify' ? 'verificação' : 'redefinição de senha'} de hoje acabou. Tente de novo amanhã.`
    })
  }
  await db.transaction(async (tx) => {
    await recordAdminAction(
      {
        kind,
        actorId: actor.id,
        actorName: actor.name,
        targetType: 'user',
        targetId: target.id,
        targetLabel: target.email
      },
      tx
    )
    await send()
  })
  return { email: target.email }
}

/**
 * WEB-193: a gestão de usuários (hoje Pessoas, `/houdini/pessoas`) buscava
 * os 200 mais novos pelo
 * `admin.listUsers` do better-auth e filtrava no navegador — conta mais antiga
 * não aparecia nem pelo e-mail exato. A busca e o papel vão para o WHERE e o
 * corte de 200 vem depois deles. Aqui e não no `listUsers`: ele busca um campo
 * por vez e com LIKE sensível a caixa, e a tela busca nome OU e-mail.
 */
export const adminUsersRouter = router({
  list: adminProcedure
    .input(
      z.object({
        search: z.string().trim().max(255).optional(),
        filter: z.enum(['fan', 'pub', 'admin', 'banned']).optional()
      })
    )
    .query(async ({ input }) => {
      const pattern = input.search ? `%${escapeLike(input.search)}%` : null
      const now = new Date()
      const where = and(
        input.filter === 'banned'
          ? eq(user.banned, true)
          : input.filter
            ? eq(user.role, input.filter)
            : undefined,
        pattern
          ? or(
              sql`${user.name} ILIKE ${pattern} ESCAPE '\\'`,
              sql`${user.email} ILIKE ${pattern} ESCAPE '\\'`,
              // O ⌘K abre a ficha pelo id (`/houdini/pessoas?pessoa=…`).
              eq(user.id, input.search ?? '')
            )
          : undefined
      )
      const [users, [matched], [counts]] = await Promise.all([
        db
          .select({
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            banned: user.banned,
            banReason: user.banReason,
            createdAt: user.createdAt,
            twoFactorEnabled: user.twoFactorEnabled,
            cityName: user.searchCityName,
            cityUf: user.searchCityUf,
            onboardingStalled: stalledSql(now)
          })
          .from(user)
          .where(where)
          .orderBy(sql`${user.createdAt} DESC, ${user.id} DESC`)
          .limit(LIMIT),
        db.select({ n: count() }).from(user).where(where),
        // O número de cada filtro é da base inteira, não da busca.
        db
          .select({
            total: count(),
            fans: sql<number>`count(*) FILTER (WHERE ${user.role} = 'fan')::int`,
            pubs: sql<number>`count(*) FILTER (WHERE ${user.role} = 'pub')::int`,
            admins: sql<number>`count(*) FILTER (WHERE ${user.role} = 'admin')::int`,
            banned: sql<number>`count(*) FILTER (WHERE ${user.banned})::int`
          })
          .from(user)
      ])
      return {
        users,
        matched: matched?.n ?? 0,
        total: counts?.total ?? 0,
        fans: counts?.fans ?? 0,
        pubs: counts?.pubs ?? 0,
        admins: counts?.admins ?? 0,
        banned: counts?.banned ?? 0
      }
    }),

  /** As últimas contas em que este admin entrou na pele, pelo Grimório. */
  impersonated: adminProcedure.query(({ ctx }) =>
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        banned: user.banned
      })
      .from(adminAction)
      .innerJoin(user, eq(user.id, adminAction.targetId))
      .where(
        and(
          eq(adminAction.kind, 'user.impersonate'),
          eq(adminAction.actorId, ctx.session.user.id)
        )
      )
      .groupBy(user.id)
      .orderBy(desc(sql`max(${adminAction.createdAt})`))
      .limit(5)
  ),

  /** Ficha da pessoa. O Grimório dela vem de `grimorio.list` por alvo. */
  ficha: adminProcedure.input(userIdInput).query(async ({ input }) => {
    const [account] = await db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role,
        createdAt: user.createdAt,
        banned: user.banned,
        banReason: user.banReason,
        banExpires: user.banExpires,
        twoFactorEnabled: user.twoFactorEnabled,
        onboardingCompleted: user.onboardingCompleted,
        onboardingProgress: user.onboardingProgress,
        cityName: user.searchCityName,
        cityUf: user.searchCityUf
      })
      .from(user)
      .where(eq(user.id, input.userId))
    if (!account) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Essa pessoa não existe.'
      })
    }
    const now = new Date()
    const [[ownerBar], [sessions], [marked], [visits], [saved], [ratings]] =
      await Promise.all([
        db
          .select({
            id: bar.id,
            name: bar.name,
            neighborhood: bar.neighborhood,
            invoiceEmail: bar.invoiceEmail,
            isActive: bar.isActive,
            subscription: {
              plan: subscription.plan,
              status: subscription.status,
              currentPeriodEnd: subscription.currentPeriodEnd
            }
          })
          .from(bar)
          .leftJoin(subscription, eq(subscription.barId, bar.id))
          .where(eq(bar.userId, account.id))
          .limit(1),
        // Só as sessões da própria pessoa: a de quem entrou na pele também é
        // dela no banco, mas não diz quando ela usou o app.
        db
          .select({
            active: count(),
            lastUsedAt: sql<Date | null>`max(${session.updatedAt})`.mapWith(
              session.updatedAt
            )
          })
          .from(session)
          .where(
            and(
              eq(session.userId, account.id),
              gte(session.expiresAt, now),
              isNull(session.impersonatedBy)
            )
          ),
        // "No app" do torcedor: jogos marcados, visitas verificadas (código
        // validado ou check-in, `visits.ts`), bares salvos e avaliações.
        db
          .select({ n: count() })
          .from(attendance)
          .where(eq(attendance.userId, account.id)),
        db
          .select({ n: count() })
          .from(visit)
          .where(eq(visit.userId, account.id)),
        db
          .select({ n: count() })
          .from(userFavoriteBars)
          .where(eq(userFavoriteBars.userId, account.id)),
        db
          .select({ n: count() })
          .from(barRating)
          .where(eq(barRating.actorUserId, account.id))
      ])
    const { onboardingProgress: progress, ...rest } = account
    return {
      account: rest,
      app: {
        marked: marked?.n ?? 0,
        visits: visits?.n ?? 0,
        saved: saved?.n ?? 0,
        ratings: ratings?.n ?? 0
      },
      // Sem passo gravado (concluiu antes da coluna, ou nunca abriu), só o
      // "feito"/"parado" de `onboardingCompleted`.
      onboarding: {
        completed: account.onboardingCompleted,
        stalled:
          !account.onboardingCompleted &&
          (account.role === 'fan' || account.role === 'pub') &&
          now.getTime() -
            new Date(progress?.at ?? account.createdAt).getTime() >=
            STALLED_AFTER_MS,
        progress:
          progress && !account.onboardingCompleted
            ? {
                flow: progress.flow,
                via: progress.via,
                at: progress.at,
                steps: onboardingTimeline(progress)
              }
            : null,
        via: progress?.via ?? null
      },
      bar: ownerBar
        ? {
            id: ownerBar.id,
            name: ownerBar.name,
            neighborhood: ownerBar.neighborhood,
            isActive: ownerBar.isActive,
            currentPlan: getCurrentPlan(ownerBar.subscription, now)
          }
        : null,
      sessions: {
        active: sessions?.active ?? 0,
        lastUsedAt: sessions?.lastUsedAt ?? null
      }
    }
  }),

  resendVerification: adminProcedure
    .input(userIdInput)
    .mutation(async ({ ctx, input }) => {
      const target = await findTarget(input.userId)
      // O better-auth calaria (responde 200 sem mandar nada); a recusa
      // explícita é para o admin não achar que o e-mail saiu.
      if (target.emailVerified) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'O e-mail dessa pessoa já está verificado.'
        })
      }
      return sendOnBehalf(
        'user.resend_verification',
        ctx.session.user,
        target,
        'verify',
        () =>
          auth.api.sendVerificationEmail({
            body: { email: target.email, callbackURL: VERIFY_CALLBACK }
          })
      )
    }),

  /**
   * Trocar o e-mail (pedido de quem usa, redesign de Pessoas). Recusa e-mail
   * de outra conta. Com "Pedir confirmação" (o padrão), a conta fica não
   * confirmada até o link chegar ao e-mail novo; sem, a Onside responde pelo
   * endereço. O antigo recebe o aviso da troca. As sessões continuam.
   *
   * Conta de bar com cliente no Stripe: o e-mail do cliente acompanha, se a
   * nota não tiver e-mail próprio (`bar.invoice_email`). O Stripe vai antes do
   * banco, como em `pub.updateInvoiceDetails`: recusa ou Stripe fora do ar não
   * troca nada.
   */
  changeEmail: adminProcedure
    .input(
      userIdInput.extend({
        email: z.string().trim().toLowerCase().email().max(255),
        requireConfirmation: z.boolean().default(true)
      })
    )
    .mutation(async ({ ctx, input }) => {
      // O aviso ao antigo é a garantia de quem não pediu a troca: sem cota
      // para ele (ou para a confirmação), nada muda hoje.
      if (
        (await emailCategoryExhausted('notices')) ||
        (input.requireConfirmation && (await emailCategoryExhausted('verify')))
      ) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message:
            'A cota de e-mails de hoje acabou e o aviso da troca não sairia. Tente de novo amanhã.'
        })
      }

      // Tudo com a linha da conta travada: duas trocas ao mesmo tempo saem uma
      // depois da outra, no Stripe e no banco na mesma ordem, e o antes do
      // Grimório e do aviso é o e-mail que esta troca substituiu de fato.
      // ponytail: a chamada ao Stripe segura a transação aberta (até o
      // QUICK_REQUEST); serve para uma ação rara de admin.
      const { target, stripe } = await db.transaction(async (tx) => {
        const [target] = await tx
          .select({
            id: user.id,
            name: user.name,
            email: user.email,
            emailVerified: user.emailVerified,
            stripeCustomerId: user.stripeCustomerId,
            invoiceEmail: bar.invoiceEmail,
            barId: bar.id
          })
          .from(user)
          .leftJoin(bar, eq(bar.userId, user.id))
          .where(eq(user.id, input.userId))
          .for('update', { of: user })
        if (!target) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Essa pessoa não existe.'
          })
        }
        if (target.email.toLowerCase() === input.email) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Esse já é o e-mail da conta.'
          })
        }
        const [other] = await tx
          .select({ name: user.name })
          .from(user)
          .where(
            and(
              sql`lower(${user.email}) = ${input.email}`,
              sql`${user.id} <> ${target.id}`
            )
          )
        if (other) throw emailTaken(other.name)

        const customerId =
          target.barId && !target.invoiceEmail ? target.stripeCustomerId : null
        let stripe = false
        if (customerId) {
          try {
            await stripeClient.customers.update(
              customerId,
              { email: input.email },
              QUICK_REQUEST
            )
            stripe = true
          } catch (error) {
            const stripeError = error as { type?: string; code?: string }
            console.error(
              JSON.stringify({
                evt: 'admin_change_email_stripe_failed',
                customerId,
                code: stripeError.code ?? null,
                message: error instanceof Error ? error.message : String(error)
              })
            )
            // Cliente apagado no Stripe: não há onde gravar.
            if (stripeError.code !== 'resource_missing') {
              throw new TRPCError({
                code: 'SERVICE_UNAVAILABLE',
                message:
                  'Não foi possível trocar o e-mail no Stripe agora. Nada mudou. Tente de novo.'
              })
            }
          }
        }

        try {
          await tx
            .update(user)
            .set({
              email: input.email,
              emailVerified: !input.requireConfirmation
            })
            .where(eq(user.id, target.id))
          await recordAdminAction(
            {
              kind: 'user.change_email',
              actorId: ctx.session.user.id,
              actorName: ctx.session.user.name,
              targetType: 'user',
              targetId: target.id,
              targetLabel: input.email,
              before: {
                email: target.email,
                emailVerified: target.emailVerified
              },
              after: {
                email: input.email,
                emailVerified: !input.requireConfirmation
              },
              detail: {
                requireConfirmation: input.requireConfirmation,
                stripe
              }
            },
            tx
          )
        } catch (error) {
          // O banco recusou depois do Stripe aceitar: com a linha ainda
          // travada, o e-mail lido é o que vale, e o Stripe volta para ele.
          if (stripe && customerId) {
            await stripeClient.customers
              .update(customerId, { email: target.email }, QUICK_REQUEST)
              .catch((revertError: unknown) =>
                console.error(
                  JSON.stringify({
                    evt: 'admin_change_email_stripe_revert_failed',
                    customerId,
                    message:
                      revertError instanceof Error
                        ? revertError.message
                        : String(revertError)
                  })
                )
              )
          }
          if (
            pgField(error, 'code') === UNIQUE_VIOLATION &&
            pgField(error, 'constraint') === 'user_email_unique'
          ) {
            throw emailTaken(null)
          }
          throw error
        }
        return { target, stripe }
      })

      // Depois da troca: a falha de um envio só vai ao log, a troca fica.
      const notice = sendEmail({
        apiKey: env.EMAIL_API_KEY,
        fromEmail: env.EMAIL_FROM,
        category: 'notices',
        to: target.email,
        ...createEmailChangeNotice({
          name: target.name,
          newEmail: input.email
        })
      })
      const confirm = input.requireConfirmation
        ? auth.api.sendVerificationEmail({
            body: { email: input.email, callbackURL: VERIFY_CALLBACK }
          })
        : Promise.resolve()
      const results = await Promise.allSettled([notice, confirm])
      const notified = results[0].status === 'fulfilled'
      for (const [i, result] of results.entries()) {
        if (result.status === 'rejected') {
          console.error(
            JSON.stringify({
              evt: 'admin_change_email_send_failed',
              which: i === 0 ? 'notice' : 'confirmation',
              userId: target.id,
              message:
                result.reason instanceof Error
                  ? result.reason.message
                  : String(result.reason)
            })
          )
        }
      }
      return {
        email: input.email,
        previous: target.email,
        requireConfirmation: input.requireConfirmation,
        stripe,
        notified
      }
    }),

  sendPasswordReset: adminProcedure
    .input(userIdInput)
    .mutation(async ({ ctx, input }) => {
      const target = await findTarget(input.userId)
      return sendOnBehalf(
        'user.send_password_reset',
        ctx.session.user,
        target,
        'reset',
        () =>
          auth.api.requestPasswordReset({
            body: { email: target.email, redirectTo: RESET_REDIRECT }
          })
      )
    })
})
