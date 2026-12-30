import { expo } from '@better-auth/expo'
import { stripe } from '@better-auth/stripe'
import { db, eq } from '@findsports_oficial/db'
import * as schema from '@findsports_oficial/db/schema/auth'
import { bar } from '@findsports_oficial/db/schema/platform'
import {
  SEARCH_RADIUS_MAX_KM,
  SEARCH_RADIUS_MIN_KM
} from '@findsports_oficial/db/search-radius'
import { userNameRefusal } from '@findsports_oficial/db/user-name'
import { env, getPublicAppUrl } from '@findsports_oficial/env/server'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx
} from 'better-auth/api'
import { admin, captcha } from 'better-auth/plugins'
import { twoFactor } from 'better-auth/plugins/two-factor'
import { z } from 'zod'
import {
  deleteStripeSubscriptionOf,
  endLiveSubscriptionOf
} from './account-deletion'
import { adminRouteRefusal } from './admin-guard'
import { isLoggedAdminPath, logAdminAction, previousRole } from './admin-log'
import { APP_ATTEST_HEADERS, appAttest, attestedRequest } from './app-attest'
import { appSessionHandoff } from './app-session-handoff'
import { runInBackground } from './background'
import {
  APP_STORE_MANAGED,
  blocksCardOverPix,
  blocksNewCheckout,
  canAccessPubBilling,
  changesBillingInterval,
  isUnusedBillingRoute,
  onAppStore,
  requiresPubBillingAccess
} from './billing-access'
import { extrairIp } from './client-ip'
import { EmailBudgetExceeded } from './email-budget'
import {
  isAuthWrite,
  isReadOnlyImpersonation,
  READ_ONLY_IMPERSONATION_MESSAGE
} from './impersonation-mode'
import { impersonationModeRoute } from './impersonation-mode-route'
import {
  checkMediaUpload,
  confirmMediaUpload,
  MediaCheckError
} from './media-upload-record'
import { sendResetPasswordEmail } from './reset-password-email'
import { isCloudflareWorkers } from './runtime'
import { assertNoSelfRoleChange } from './self-role-change'
import { avatarPathname, isSafeUserImage } from './session-image'
import { sessionTokenGuard } from './session-token'
import { recordSignupOrigin } from './signup-origin-record'
import { startCookies } from './start-cookies'
import { checkoutParamsFor } from './stripe-checkout'
import { stripeClient } from './stripe-client'
import { planForLookupKey, STRIPE_PLANS } from './stripe-plan'
import { syncStripeEvent } from './stripe-sync'
import {
  APP_SCHEME,
  buildTrustedOrigins,
  resetRedirectTarget
} from './trusted-origins'
import { revokeOtherSessionsOnTwoFactorEnable } from './two-factor-enable'
import { publicEmailUrl, sendVerificationEmail } from './verification-email'
import { verifyEmailRespectsTwoFactor } from './verify-email-two-factor'

/**
 * Verificação e reset recusados pelo orçamento de e-mail (`email-budget.ts`)
 * saem calados: o better-auth responde como sempre, sem dizer se o endereço
 * existe, e o provedor não é chamado. A recusa já foi ao log.
 */
async function withinEmailBudget(send: Promise<void>): Promise<void> {
  try {
    await send
  } catch (error) {
    if (!(error instanceof EmailBudgetExceeded)) throw error
  }
}

/**
 * IP de quem pediu o e-mail, pela mesma regra do contexto do tRPC. Chamada
 * do servidor (`auth.api`, como o admin) não traz requisição.
 */
function emailRequestIp(request: Request | undefined): string | undefined {
  return request ? extrairIp(request.headers) : undefined
}

function cookieDomainFor(baseUrl: string): string | undefined {
  const host = new URL(baseUrl).hostname.replace(/^www\./, '')
  if (host === 'onside.sh') return host
  return undefined
}

/**
 * Turnstile nas rotas públicas que criam conta, disparam e-mail para um
 * endereço qualquer ou testam senha (login). O plugin lê o token do header
 * `x-captcha-response` e manda o IP de `advanced.ipAddress` (o
 * `cf-connecting-ip` no Worker). Só vale para requisição HTTP: chamada por
 * `auth.api` não passa por ele (`captcha-scope.test.ts`).
 *
 * Sem `TURNSTILE_SECRET_KEY` o plugin nem entra. Em produção no `onside.sh`
 * o env recusa subir sem ele (`packages/env/src/server.ts`); o aviso abaixo
 * fica para o preview e o resto.
 */
function turnstilePlugin() {
  if (env.TURNSTILE_SECRET_KEY) {
    const turnstile = captcha({
      provider: 'cloudflare-turnstile',
      secretKey: env.TURNSTILE_SECRET_KEY,
      endpoints: [
        '/sign-up/email',
        '/sign-in/email',
        '/request-password-reset',
        '/send-verification-email'
      ]
    })
    // O app iOS prova quem é pelo App Attest (`app-attest.ts`) e não mostra
    // o Turnstile; sem asserção válida, o pedido cai no Turnstile de sempre.
    return {
      ...turnstile,
      onRequest: async (
        request: Request,
        ctx: Parameters<typeof turnstile.onRequest>[1]
      ) =>
        request.headers.has(APP_ATTEST_HEADERS.assertion) &&
        (await attestedRequest(request))
          ? undefined
          : turnstile.onRequest(request, ctx)
    }
  }
  if (env.NODE_ENV === 'production') {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'turnstile_disabled',
        reason: 'TURNSTILE_SECRET_KEY ausente'
      })
    )
  }
  // Plugin vazio, e não array condicional: espalhar `[]` na lista de plugins
  // tira dela o tipo de tupla, e a inferência dos campos do admin se perde.
  return { id: 'captcha-disabled' }
}

/**
 * `role` que o cadastro aceita do cliente: torcedor ou bar, nunca `admin`.
 * Vale em `additionalFields` e no plugin que vem depois do admin(), para a
 * recusa não depender da ordem nem da presença dos plugins.
 */
const SIGN_UP_ROLE_FIELD = {
  type: 'string',
  required: false,
  defaultValue: 'fan',
  input: true,
  validator: { input: z.enum(['fan', 'pub']) }
} as const

/** WEB-390: o cookie do modo da pele, com o mesmo domínio do de sessão. */
export function impersonationModeCookieOptions(expires: Date) {
  const domain = cookieDomainFor(env.BETTER_AUTH_URL)
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: env.BETTER_AUTH_URL.startsWith('https:'),
    path: '/',
    expires,
    ...(domain ? { domain } : {})
  }
}

export function createAuth() {
  const cookieDomain = cookieDomainFor(env.BETTER_AUTH_URL)

  return betterAuth({
    appName: 'Onside',
    advanced: {
      backgroundTasks: { handler: runInBackground },
      // WEB-199: no Workers o `x-forwarded-for` traz o que o cliente mandou;
      // fora dele (dev, testes) fica o padrão, ver `runtime.ts`.
      ...(isCloudflareWorkers
        ? { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } }
        : {}),
      ...(cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: cookieDomain
            }
          }
        : {})
    },
    databaseHooks: {
      user: {
        create: {
          // Depois do commit do cadastro (better-auth enfileira o `after`).
          after: async (created, context) => {
            await recordSignupOrigin(
              created.id,
              context?.headers ?? context?.request?.headers
            )
          }
        }
      }
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // WEB-390: na pele em "Só olhar", nada grava pelo better-auth. Sem
        // cookie não há sessão a conferir (webhook, cadastro).
        if (
          ctx.headers?.has('cookie') &&
          isAuthWrite(ctx.path, ctx.method ?? ctx.request?.method)
        ) {
          const session = await getSessionFromCtx(ctx)
          if (isReadOnlyImpersonation(session, ctx.headers)) {
            throw new APIError('FORBIDDEN', {
              message: READ_ONLY_IMPERSONATION_MESSAGE
            })
          }
        }
        // O token de redefinição de senha não vai a `onside://` (qualquer app
        // registra o esquema): só ao site. O esquema do app vira a página do
        // site, para o build antigo do app seguir funcionando; o resto que não
        // é do site é recusado. Ver `resetRedirectTarget`.
        if (
          ctx.path === '/request-password-reset' ||
          ctx.path === '/reset-password/:token'
        ) {
          const fromBody = ctx.path === '/request-password-reset'
          const target = fromBody
            ? (ctx.body as { redirectTo?: unknown } | undefined)?.redirectTo
            : ctx.query?.callbackURL
          const decision = resetRedirectTarget(
            target,
            ctx.context.trustedOrigins
          )
          if (!decision) {
            throw new APIError('BAD_REQUEST', {
              message:
                'Endereço de redefinição de senha não permitido. Atualize o app ou redefina pelo site.',
              code: 'RESET_REDIRECT_NOT_ALLOWED'
            })
          }
          if ('replace' in decision) {
            return {
              context: fromBody
                ? { body: { ...ctx.body, redirectTo: decision.replace } }
                : { query: { ...ctx.query, callbackURL: decision.replace } }
            }
          }
          return
        }
        // WEB-383: 2FA obrigatório e rotas admin sem uso desligadas.
        if (ctx.path?.startsWith('/admin/')) {
          const refusal = adminRouteRefusal(
            ctx.path,
            await getSessionFromCtx(ctx)
          )
          if (refusal) throw new APIError('FORBIDDEN', { message: refusal })
        }
        // WEB-384: o Grimório registra a troca de papel com o valor de antes,
        // que o `after` já não consegue ler.
        if (ctx.path === '/admin/set-role') {
          return {
            context: { houdiniRoleBefore: await previousRole(ctx.body ?? {}) }
          }
        }
        // `image` só entra pelo avatar enviado ao nosso store: um host
        // qualquer veria IP e horário de quem vê a foto. No cadastro ainda
        // não há usuário, então ali só cabe vazio.
        if (ctx.path === '/update-user' || ctx.path === '/sign-up/email') {
          const image = (ctx.body as { image?: unknown } | undefined)?.image
          if (image !== undefined && image !== null && image !== '') {
            const sessionUser =
              ctx.path === '/update-user'
                ? (await getSessionFromCtx(ctx))?.user
                : undefined
            const userId = sessionUser?.id
            if (!isSafeUserImage(image, userId, env)) {
              throw new APIError('BAD_REQUEST', {
                message: 'A foto precisa ser enviada pelo upload do perfil.'
              })
            }
            // Foto nova (o `?v=` muda a cada envio): só com um envio aberto
            // desta conta e bytes de imagem. A mesma URL de volta não confere.
            if (userId && image !== sessionUser?.image) {
              const upload = {
                userId,
                key: avatarPathname(userId),
                kind: 'avatar' as const
              }
              try {
                await checkMediaUpload(upload)
              } catch (err) {
                if (err instanceof MediaCheckError) {
                  throw new APIError('BAD_REQUEST', { message: err.message })
                }
                throw err
              }
              await confirmMediaUpload(upload)
            }
          }
          if (ctx.path === '/update-user') assertNoSelfRoleChange(ctx.body)
          // O nome vai no e-mail de confirmação: teto e nada de link ou
          // quebra de linha (`user-name.ts`). Segue sem os espaços das pontas.
          const name = (ctx.body as { name?: unknown } | undefined)?.name
          if (typeof name === 'string') {
            const refusal = userNameRefusal(name)
            if (refusal) {
              throw new APIError('BAD_REQUEST', {
                message: refusal,
                code: 'INVALID_NAME'
              })
            }
            return { context: { body: { ...ctx.body, name: name.trim() } } }
          }
        }
        if (!requiresPubBillingAccess(ctx.path)) return
        if (isUnusedBillingRoute(ctx.path)) {
          throw new APIError('NOT_FOUND')
        }
        const session = await getSessionFromCtx(ctx)
        if (!canAccessPubBilling(session?.user ?? null)) {
          throw new APIError('FORBIDDEN', {
            message:
              'Apenas bares com e-mail verificado podem acessar cobrança.'
          })
        }
        const upgrade = ctx.path === '/subscription/upgrade'
        if (
          (upgrade || ctx.path === '/subscription/billing-portal') &&
          session
        ) {
          const ownerBar = await db.query.bar.findFirst({
            where: eq(bar.userId, session.user.id),
            with: { subscription: true }
          })
          if (onAppStore(ownerBar?.subscription)) {
            throw new APIError('CONFLICT', {
              message: APP_STORE_MANAGED,
              code: 'APP_STORE_SUBSCRIPTION'
            })
          }
          if (!upgrade) return
          // WEB-172: plano parado regulariza a assinatura que existe; a tela
          // já não oferece checkout, isto cobre a rota chamada direto.
          if (blocksNewCheckout(ownerBar?.subscription ?? null)) {
            throw new APIError('CONFLICT', {
              message:
                'Seu plano está com pagamento pendente. Regularize a assinatura em “Assinatura e pagamentos” antes de contratar de novo.',
              code: 'SUBSCRIPTION_PAST_DUE'
            })
          }
          if (blocksCardOverPix(ownerBar?.subscription ?? null)) {
            throw new APIError('CONFLICT', {
              message:
                'Sua assinatura é no Pix: passe para o cartão pela tela de planos.',
              code: 'PIX_SWITCH_UNAVAILABLE'
            })
          }
          // A metadata do corpo vai para a assinatura no Stripe, e o webhook
          // lê dali o que o servidor grava (`founderCoupon`,
          // `pixUpgradeCents`). O app não manda nenhuma.
          if ((ctx.body as { metadata?: unknown })?.metadata !== undefined) {
            throw new APIError('BAD_REQUEST', {
              message: 'Pedido de assinatura inválido.'
            })
          }
          // WEB-442: a assinatura do cartão troca de plano no intervalo dela.
          const current = ownerBar?.subscription
          if (
            current?.provider === 'stripe' &&
            current.externalSubscriptionId &&
            (current.status === 'active' || current.status === 'trialing')
          ) {
            const [row] = await db
              .select({
                billingInterval: schema.stripeSubscription.billingInterval
              })
              .from(schema.stripeSubscription)
              .where(
                eq(
                  schema.stripeSubscription.stripeSubscriptionId,
                  current.externalSubscriptionId
                )
              )
            const annual = (ctx.body as { annual?: unknown })?.annual === true
            if (
              changesBillingInterval(
                row?.billingInterval ?? current.billingInterval,
                annual
              )
            ) {
              throw new APIError('CONFLICT', {
                message:
                  'A troca de plano fica no intervalo da sua assinatura. Para mudar entre mensal e anual, fale com a Onside.',
                code: 'BILLING_INTERVAL_MISMATCH'
              })
            }
          }
        }
      }),
      // WEB-384: depois de a rota do plugin admin responder sem erro.
      after: createAuthMiddleware(async (ctx) => {
        if (!isLoggedAdminPath(ctx.path)) return
        if (ctx.context.returned instanceof APIError) return
        const session = await getSessionFromCtx(ctx)
        if (!session) return
        await logAdminAction({
          path: ctx.path,
          body: ctx.body ?? {},
          session,
          roleBefore: (ctx as { houdiniRoleBefore?: string | null })
            .houdiniRoleBefore
        })
      })
    },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: schema
    }),
    trustedOrigins: buildTrustedOrigins({
      baseUrl: env.BETTER_AUTH_URL,
      nodeEnv: env.NODE_ENV,
      developmentOrigin: env.AUTH_DEV_TRUSTED_ORIGIN,
      appScheme: APP_SCHEME
    }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      // WEB-53: recuperação self-service pelo fluxo nativo do better-auth.
      //
      // O endpoint `/request-password-reset` já responde a mesma mensagem
      // para e-mail existente e inexistente (e ainda simula a geração do
      // token para nivelar o tempo de resposta), então não há enumeração de
      // contas a proteger aqui — a UI só não pode acrescentar o que o
      // servidor calou.
      // 30 minutos, o prazo que o app e o design anunciam.
      resetPasswordTokenExpiresIn: 30 * 60,
      // Quem redefine a senha normalmente é quem perdeu o acesso; se a conta
      // estava comprometida, as sessões do invasor precisam cair junto.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }, request) => {
        const publicAppUrl = getPublicAppUrl()
        await withinEmailBudget(
          sendResetPasswordEmail({
            apiKey: env.EMAIL_API_KEY,
            fromEmail: env.EMAIL_FROM,
            to: user.email,
            name: user.name,
            ip: emailRequestIp(request),
            // `url` sai com o host de `BETTER_AUTH_URL`, que localmente é
            // localhost e não abre na caixa de entrada de ninguém.
            resetUrl: publicEmailUrl(url, publicAppUrl, env.BETTER_AUTH_URL)
          })
        )
      },
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        role: 'fan',
        banned: false,
        banReason: null,
        banExpires: null,
        twoFactorEnabled: false,
        stripeCustomerId: null,
        ...additionalFields,
        id
      })
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }, request) => {
        const publicAppUrl = getPublicAppUrl()
        await withinEmailBudget(
          sendVerificationEmail({
            apiKey: env.EMAIL_API_KEY,
            fromEmail: env.EMAIL_FROM,
            to: user.email,
            name: user.name,
            // Só o cadastro manda para endereço novo; reenvio, login sem
            // verificar e admin são de conta que já existe.
            category:
              request &&
              new URL(request.url).pathname.endsWith('/sign-up/email')
                ? 'signup'
                : 'verify',
            ip: emailRequestIp(request),
            verificationUrl: publicEmailUrl(
              url,
              publicAppUrl,
              env.BETTER_AUTH_URL
            )
          })
        )
      }
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: (accountUser) =>
          endLiveSubscriptionOf(accountUser.id, stripeClient),
        afterDelete: (accountUser) => deleteStripeSubscriptionOf(accountUser.id)
      },
      additionalFields: {
        role: SIGN_UP_ROLE_FIELD,
        onboardingCompleted: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false
        },
        searchRadiusKm: {
          type: 'number',
          required: false,
          defaultValue: 3,
          input: true,
          // `updateUser` grava direto: sem isto, qualquer número ia ao banco.
          validator: {
            input: z
              .number()
              .int()
              .min(SEARCH_RADIUS_MIN_KM)
              .max(SEARCH_RADIUS_MAX_KM)
          }
        }
      }
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    rateLimit: {
      // ESC-11: o padrão guarda o contador num Map em memória do processo.
      // Em serverless cada instância tem o seu, e ele some entre invocações,
      // então login e cadastro ficavam abertos a força bruta na prática.
      // No Postgres o contador passa a ser compartilhado.
      //
      // As regras não foram mexidas: o better-auth já aplica 3 tentativas por
      // 10s em sign-in, sign-up, troca de senha e de e-mail, e janelas mais
      // longas nos envios de e-mail. Sobrescrever isso com uma regra própria
      // SUBSTITUIRIA a padrão, e afrouxaria o que já estava certo.
      //
      // Ligado explicitamente: a proteção não deve depender de NODE_ENV.
      enabled: true,
      storage: 'database'
    },
    session: {
      // ESC-02: sem isto, toda requisição tRPC, toda navegação SSR e toda
      // rota REST fazia um SELECT em `session` + `user`. O cache guarda a
      // sessão num cookie assinado, e a leitura passa a ser local.
      //
      // maxAge curto de propósito: enquanto o cookie é válido, mudanças
      // feitas por um admin sobre OUTRO usuário (banir, trocar papel) não
      // têm como invalidá-lo, então essa é a janela máxima de propagação.
      // 60s já captura praticamente todas as rajadas de requisições de um
      // carregamento de página, que é de onde vem o ganho.
      //
      // Mutações que o próprio usuário faz sobre a própria sessão são
      // seguras: `authClient.updateUser` e a impersonação do plugin admin
      // passam por `setSessionCookie`, que reescreve este cache. A exceção
      // é o onboarding, que atualiza `user` direto pelo Drizzle — por isso
      // as rotas de onboarding chamam `refreshSessionCache()` no sucesso.
      cookieCache: {
        // E2E (WEB-174): sem cache, papel e ban gravados direto no banco
        // valem na requisição seguinte, e não 60s depois.
        enabled: !env.E2E_DISABLE_CACHES,
        maxAge: 60,
        // v2: fotos deixam de ir no cookie (eram data URL de ~25 KB e
        // estouravam o limite de header — 494 REQUEST_HEADER_TOO_LARGE).
        version: '2'
      }
    },
    plugins: [
      turnstilePlugin(),
      twoFactor({ issuer: 'Onside' }),
      revokeOtherSessionsOnTwoFactorEnable(),
      // Antes do expo(): o link de confirmação não entra em conta com 2FA.
      verifyEmailRespectsTwoFactor(),
      admin({
        adminRoles: ['admin'],
        defaultRole: 'fan'
      }),
      // O admin() acima redeclara `role` com `input: false`, e o cadastro não
      // conseguiria escolher torcedor ou bar. Campo de plugin substitui o
      // anterior inteiro (o último vence), então este devolve a entrada com
      // o mesmo `SIGN_UP_ROLE_FIELD` de `additionalFields`: só `fan` ou `pub`.
      {
        id: 'allow-role-on-signup',
        schema: { user: { fields: { role: SIGN_UP_ROLE_FIELD } } }
      },
      // Cobrança pelo Stripe (WEB-31). O plugin cuida de checkout, portal e
      // da verificação da assinatura do webhook (`/stripe/webhook`); o estado
      // dele fica em `stripe_subscription`. O que o app lê — plano, situação e
      // fim do período em `subscription` — quem grava é o `onEvent`.
      stripe({
        stripeClient,
        // Sem o segredo o webhook responde 500 em vez de aceitar sem conferir;
        // em produção o env nem sobe sem ele (`packages/env/src/server.ts`).
        stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
        // O cliente no Stripe nasce no primeiro checkout, com o e-mail do
        // dono do bar: é para lá que o Stripe manda recibo e aviso (PRO-5).
        createCustomerOnSignUp: false,
        // `subscription` já é a nossa tabela, em `platform.ts`.
        schema: { subscription: { modelName: 'stripeSubscription' } },
        // Aqui, e não nos `onSubscription*`: o plugin engole o erro desses e
        // responde 200, e o Stripe não reenviaria. Erro no `onEvent` vira 400.
        onEvent: (event) => syncStripeEvent(event, stripeClient),
        subscription: {
          enabled: true,
          plans: STRIPE_PLANS,
          requireEmailVerification: true,
          // `annual` é o do pedido (`subscription.upgrade`): o cupom de
          // fundador é só do mensal (WEB-442).
          getCheckoutSessionParams: async (
            { user, subscription, plan },
            _req,
            ctx
          ) => ({
            params: await checkoutParamsFor(
              user,
              subscription.stripeCustomerId,
              stripeClient,
              {
                annual: ctx?.body?.annual === true,
                plan: planForLookupKey(plan.lookupKey) ?? undefined
              }
            )
          })
        }
      }),
      // Depois do stripe(): ele declara `user.stripeCustomerId` sem
      // `input: false`, e o cadastro e o `/update-user` o aceitavam do
      // cliente. Quem grava é o servidor (plugin, checkout, Pix → cartão).
      {
        id: 'server-owned-stripe-customer',
        schema: {
          user: {
            fields: {
              stripeCustomerId: {
                type: 'string',
                required: false,
                input: false
              }
            }
          }
        }
      },
      sessionTokenGuard(),
      // A troca "Só olhar" / "Pode agir" do app (`impersonation-mode-route.ts`).
      impersonationModeRoute(),
      // O app nativo (`apps/mobile`): troca o cookie de navegador pela sessão
      // guardada no aparelho e aceita `onside://` como origem.
      expo(),
      // Logo depois do `expo()`: tira a sessão da URL de volta ao app e põe no
      // lugar um código de uso único (ver `app-session-handoff.ts`).
      appSessionHandoff(),
      appAttest(),
      // Por último: o plugin repassa ao TanStack Start os cookies que os
      // `hooks.after` anteriores gravaram. Plugin depois dele que grave cookie
      // (twoFactor, admin) teria o `Set-Cookie` perdido. É o nosso, e não o
      // `tanstackStartCookies` do better-auth: ver `start-cookies.ts`.
      startCookies()
    ]
  })
}

export const auth = createAuth()
