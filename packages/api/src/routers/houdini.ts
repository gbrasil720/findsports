import {
  and,
  count,
  db,
  eq,
  inArray,
  isNull,
  or,
  type SQL,
  sql
} from '@findsports_oficial/db'
import {
  brasiliaDaySql,
  brasiliaDayStartSql,
  brasiliaTodaySql,
  utcNowSql
} from '@findsports_oficial/db/event-window-sql'
import { aiRun } from '@findsports_oficial/db/schema/ai'
import { user } from '@findsports_oficial/db/schema/auth'
import { appConfig } from '@findsports_oficial/db/schema/config'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import {
  bar,
  barPhoto,
  event,
  subscription
} from '@findsports_oficial/db/schema/platform'
import { barRating } from '@findsports_oficial/db/schema/rating'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import {
  readCodeTally,
  readUnregisteredAlerts,
  readUnvalidatedCodeAlerts
} from '../lib/attendance'
import { getCurrentPlan } from '../lib/current-plan'
import { escapeLike } from '../lib/escape-like'
import { JOB_NAMES, lastJobRun } from '../lib/jobs'
import { expectedSearchPlan } from './admin-bars'
import { listedGames } from './admin-events'
import { houdiniAdsRouter } from './houdini-ads'
import { houdiniIaRouter } from './houdini-ia'
import { houdiniNumbersRouter } from './houdini-numbers'
import { houdiniWeeklyGamesRouter } from './houdini-weekly-games'

const DAY = 24 * 3_600_000
const SEARCH_LIMIT = 8

/** Quantas linhas passam no filtro, como inteiro (o `count` é bigint). */
const tally = (where: SQL | undefined) =>
  sql<number>`(count(*) filter (where ${where}))::int`

// As colunas são `timestamp` sem fuso, em UTC. O ISO com `Z` vira esse mesmo
// instante: o Postgres descarta o fuso ao converter para `timestamp`.
const iso = (date: Date) => date.toISOString()

// Teste do cadastro: `trialing` sem assinatura no Stripe. É o que a
// reconciliação diária tira do ar quando vence (WEB-357).
const signupTrial = and(
  eq(subscription.status, 'trialing'),
  isNull(subscription.externalSubscriptionId)
)

/**
 * Teste do cadastro que acaba até o fim do sexto dia depois de hoje, no
 * horário de Brasília: as sete colunas da Ampulheta, e o cartão do Início
 * conta o mesmo. Entra também o que já venceu e segue no ar à espera da
 * reconciliação (sem data conta como vencido, como lá): a coluna de hoje.
 */
const trialEndingThisWeek = and(
  signupTrial,
  sql`(${subscription.currentPeriodEnd} IS NULL OR ${subscription.currentPeriodEnd} < ${brasiliaDayStartSql(brasiliaTodaySql(), 7)})`
)

/** Dias entre hoje e o fim do teste, contados no calendário de Brasília. */
const spDaysUntilEnd = sql<number>`(${brasiliaDaySql(subscription.currentPeriodEnd)} - ${brasiliaTodaySql()})`

const upcomingGames = sql<number>`(
  SELECT count(*)::int FROM ${event}
  WHERE ${event.barId} = ${bar.id} AND ${event.startsAt} > ${utcNowSql()}
    AND ${event.publishedAt} IS NOT NULL
)`

// ponytail: teto fixo nas listas da Ampulheta; paginar se passar disso.
const AMPULHETA_LIMIT = 200

/** Janela dos códigos na ficha dos Fantasmas. */
const FANTASMA_DAYS = 30

// ponytail: teto por tipo no "Pede a sua mão"; o resto aparece em Bares.
const PEDE_LIMIT = 20

/** Rotinas cuja última execução falhou, com a hora e o erro. */
async function failedJobs() {
  const runs = await Promise.all(JOB_NAMES.map(lastJobRun))
  return runs.flatMap((run) =>
    run && !run.ok
      ? [{ job: run.job, startedAt: run.startedAt, error: run.error }]
      : []
  )
}

/**
 * Fila da Revisão (WEB-462, WEB-478, WEB-451): fotos, descrições e
 * comentários das avaliações à espera, a mesma fila de `adminReview.queue`.
 */
async function reviewQueue() {
  const [[photos], [descriptions], [comments]] = await Promise.all([
    db
      .select({ n: count() })
      .from(barPhoto)
      .where(eq(barPhoto.status, 'pending')),
    db
      .select({ n: count() })
      .from(bar)
      .where(eq(bar.descriptionReview, 'pending')),
    db
      .select({ n: count() })
      .from(barRating)
      .where(eq(barRating.commentReview, 'pending'))
  ])
  return {
    photos: photos?.n ?? 0,
    descriptions: descriptions?.n ?? 0,
    comments: comments?.n ?? 0
  }
}

/**
 * Execução da IA em `running` há mais de uma hora: não termina mais, e a
 * rotina `ai_stale_runs` só a fecha no cron seguinte (`closeStaleRuns`).
 */
async function stuckAiRuns() {
  const [row] = await db
    .select({ n: count() })
    .from(aiRun)
    .where(
      and(
        eq(aiRun.status, 'running'),
        sql`${aiRun.createdAt} <= now() - interval '1 hour'`
      )
    )
  return row?.n ?? 0
}

/**
 * WEB-391: o Início do Houdini e o ⌘K. Só leitura, montado com o que as
 * tabelas já registram.
 */
export const houdiniRouter = router({
  /** A tela "IA": testes, gasto e limites da IA. */
  ads: houdiniAdsRouter,
  ia: houdiniIaRouter,
  jogosDaSemana: houdiniWeeklyGamesRouter,
  numeros: houdiniNumbersRouter,

  overview: adminProcedure.query(async () => {
    const now = new Date()
    const since = iso(new Date(now.getTime() - DAY))
    const [
      [people],
      [bars],
      ghosts,
      silentGames,
      [newBars],
      [games],
      [spells],
      failed,
      review
    ] = await Promise.all([
      db
        .select({
          total: count(),
          novas: tally(
            sql`${user.createdAt} > ${iso(new Date(now.getTime() - DAY))}`
          )
        })
        .from(user),
      db
        .select({
          noAr: count(),
          // Mesmos dois ramos de `getCurrentPlan`: `active` dá o plano, e
          // `trialing` só enquanto o período não venceu.
          emTeste: tally(
            and(
              eq(subscription.status, 'trialing'),
              sql`${subscription.currentPeriodEnd} > ${iso(now)}`
            )
          ),
          pagando: tally(eq(subscription.status, 'active')),
          testesAcabando: tally(trialEndingThisWeek)
        })
        .from(bar)
        .leftJoin(subscription, eq(subscription.barId, bar.id))
        .where(eq(bar.isActive, true)),
      readUnregisteredAlerts(),
      readUnvalidatedCodeAlerts(),
      db
        .select({ n: count() })
        .from(bar)
        .where(sql`${bar.createdAt} > ${since}`),
      db.select({ n: count() }).from(event).where(listedGames),
      // Feitiço lançado e ainda valendo, como `carregarAppConfigGravada` lê.
      db
        .select({ n: count() })
        .from(appConfig)
        .where(
          sql`${appConfig.expiresAt} IS NULL OR ${appConfig.expiresAt} > ${utcNowSql()}`
        ),
      failedJobs(),
      reviewQueue()
    ])
    return {
      people: { total: people?.total ?? 0, novas: people?.novas ?? 0 },
      bars: {
        noAr: bars?.noAr ?? 0,
        emTeste: bars?.emTeste ?? 0,
        pagando: bars?.pagando ?? 0,
        novos: newBars?.n ?? 0
      },
      testesAcabando: bars?.testesAcabando ?? 0,
      fantasmas: new Set([...ghosts, ...silentGames].map((g) => g.barId)).size,
      jogosFuturos: games?.n ?? 0,
      feiticosLancados: spells?.n ?? 0,
      rotinasFalhando: failed.length,
      revisao: review.photos + review.descriptions + review.comments
    }
  }),

  /**
   * WEB-386: a Ampulheta. `ending` são os bares no ar cujo teste do cadastro
   * acaba nesta semana, com o dia (0 = hoje, no calendário de Brasília).
   *
   * `gone` são os que estão fora do ar com o teste vencido nos últimos 7 dias.
   * A reconciliação não anota quais bares desligou (o `job_run` guarda só a
   * contagem), então a data é a do fim do teste: o bar saiu na execução
   * seguinte, até um dia depois. Fica de fora o bar que um admin tirou do ar
   * (o último liga/desliga dele no Grimório é desligar): religar ali
   * desfaria uma decisão, não um vencimento.
   */
  ampulheta: adminProcedure.query(async () => {
    const lastOnOff = sql`(
      SELECT ${adminAction.kind} FROM ${adminAction}
      WHERE ${adminAction.targetType} = 'bar'
        AND ${adminAction.targetId} = ${bar.id}
        AND ${adminAction.kind} IN ('bar.take_off_air', 'bar.put_on_air')
      ORDER BY ${adminAction.createdAt} DESC
      LIMIT 1
    )`
    const columns = {
      id: bar.id,
      name: bar.name,
      neighborhood: bar.neighborhood,
      plan: subscription.plan,
      currentPeriodEnd: subscription.currentPeriodEnd,
      // Pix escolhido no teste, à espera do fim dele para autorizar: o bar
      // vai virar assinante, não cair.
      pixAfterTrialAt: subscription.pixAfterTrialAt,
      upcomingGames
    }
    const [ending, gone] = await Promise.all([
      db
        .select({
          ...columns,
          status: subscription.status,
          day: sql<number>`GREATEST(0, COALESCE(${spDaysUntilEnd}, 0))`
        })
        .from(bar)
        .innerJoin(subscription, eq(subscription.barId, bar.id))
        .where(and(eq(bar.isActive, true), trialEndingThisWeek))
        .orderBy(sql`${subscription.currentPeriodEnd} ASC NULLS FIRST`)
        .limit(AMPULHETA_LIMIT),
      db
        .select({ ...columns, daysAgo: sql<number>`-${spDaysUntilEnd}` })
        .from(bar)
        .innerJoin(subscription, eq(subscription.barId, bar.id))
        .where(
          and(
            eq(bar.isActive, false),
            signupTrial,
            sql`${subscription.currentPeriodEnd} <= ${utcNowSql()}`,
            sql`${subscription.currentPeriodEnd} > ${utcNowSql()} - interval '7 days'`,
            sql`${lastOnOff} IS DISTINCT FROM 'bar.take_off_air'`
          )
        )
        .orderBy(sql`${subscription.currentPeriodEnd} DESC`)
        .limit(AMPULHETA_LIMIT)
    ])
    const now = new Date()
    return {
      // O plano do teste pela regra de recurso pago: o que já venceu e
      // espera a reconciliação aparece sem plano.
      ending: ending.map(({ status, ...row }) => ({
        ...row,
        currentPlan: getCurrentPlan({ ...row, status }, now)
      })),
      gone
    }
  }),

  /**
   * Os Fantasmas numa lista só de bares: os dois alertas de
   * `lib/attendance.ts` juntos, cada bar com os motivos e a data do último
   * sinal (o jogo mais recente que o pôs aqui).
   */
  fantasmas: adminProcedure.query(async () => {
    const [ghosts, silent] = await Promise.all([
      readUnregisteredAlerts(),
      readUnvalidatedCodeAlerts()
    ])
    type Row = {
      barId: string
      barName: string
      unregisteredGames: number
      silentGames: number
      silentCodes: number
      lastSignalAt: Date | null
    }
    const rows = new Map<string, Row>()
    const later = (a: Date | null, b: Date | null) =>
      !a ? b : !b ? a : a > b ? a : b
    for (const g of ghosts) {
      rows.set(g.barId, {
        barId: g.barId,
        barName: g.barName,
        unregisteredGames: g.unregisteredGames,
        silentGames: 0,
        silentCodes: 0,
        lastSignalAt: g.lastGameAt
      })
    }
    for (const g of silent) {
      const row = rows.get(g.barId) ?? {
        barId: g.barId,
        barName: g.barName,
        unregisteredGames: 0,
        silentGames: 0,
        silentCodes: 0,
        lastSignalAt: null
      }
      row.silentGames += 1
      row.silentCodes += g.codes
      row.lastSignalAt = later(row.lastSignalAt, g.startsAt)
      rows.set(g.barId, row)
    }
    const ids = [...rows.keys()]
    const places = ids.length
      ? await db
          .select({ id: bar.id, neighborhood: bar.neighborhood })
          .from(bar)
          .where(inArray(bar.id, ids))
      : []
    const where = new Map(places.map((p) => [p.id, p.neighborhood]))
    return [...rows.values()]
      .map((row) => ({ ...row, neighborhood: where.get(row.barId) ?? null }))
      .sort(
        (a, b) =>
          b.unregisteredGames - a.unregisteredGames ||
          b.silentGames - a.silentGames ||
          a.barName.localeCompare(b.barName, 'pt-BR')
      )
  }),

  /**
   * A ficha de um bar nos Fantasmas: códigos dos jogos dos últimos 30 dias e
   * quantos o bar validou, a mesma conta de todos os Elite para comparar, as
   * quatro leituras do cruzamento (mesmo abaixo do piso do alerta) e os jogos
   * com códigos e nenhum validado.
   */
  fantasma: adminProcedure
    .input(z.object({ barId: z.string().min(1) }))
    .query(async ({ input }) => {
      const [[found], [readings], silent, codes, elite] = await Promise.all([
        db
          .select({
            id: bar.id,
            name: bar.name,
            neighborhood: bar.neighborhood,
            city: bar.city,
            ownerId: bar.userId,
            phone: bar.phone,
            phoneAcceptsWhatsapp: bar.phoneAcceptsWhatsapp,
            plan: subscription.plan,
            status: subscription.status,
            currentPeriodEnd: subscription.currentPeriodEnd
          })
          .from(bar)
          .leftJoin(subscription, eq(subscription.barId, bar.id))
          .where(eq(bar.id, input.barId)),
        readUnregisteredAlerts(input.barId),
        readUnvalidatedCodeAlerts(input.barId),
        readCodeTally(FANTASMA_DAYS, input.barId),
        readCodeTally(FANTASMA_DAYS)
      ])
      if (!found) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Bar não encontrado.'
        })
      }
      const { plan, status, currentPeriodEnd, ...rest } = found
      return {
        bar: {
          ...rest,
          currentPlan:
            plan && status
              ? getCurrentPlan({ plan, status, currentPeriodEnd })
              : null
        },
        days: FANTASMA_DAYS,
        codes,
        elite,
        readings: {
          bothRegistered: readings?.bothRegistered ?? 0,
          unregistered: readings?.unregistered ?? 0,
          burned: readings?.burned ?? 0,
          noShow: readings?.noShow ?? 0
        },
        silentGames: silent.map((g) => ({
          eventId: g.eventId,
          game: g.game,
          startsAt: g.startsAt,
          codes: g.codes
        }))
      }
    }),

  /**
   * WEB-480: "Pede a sua mão" do Início. Só o que as tabelas já dizem: fatura
   * sem pagar (`past_due`), rotina cuja última execução falhou, busca atrás
   * do plano e teste do cadastro que acaba hoje (a coluna de hoje da
   * Ampulheta, vencidos à espera da reconciliação inclusive). E também a
   * fila da Revisão e a execução da IA presa.
   */
  pedeAMao: adminProcedure.query(async () => {
    const [pastDue, drift, endingToday, [later], jobs, review, stuckAi] =
      await Promise.all([
        db
          .select({ id: bar.id, name: bar.name, plan: subscription.plan })
          .from(subscription)
          .innerJoin(bar, eq(bar.id, subscription.barId))
          .where(eq(subscription.status, 'past_due'))
          .orderBy(sql`${subscription.updatedAt} DESC`)
          .limit(PEDE_LIMIT),
        db
          .select({
            id: bar.id,
            name: bar.name,
            barPlan: bar.plan,
            expectedSearchPlan
          })
          .from(bar)
          .leftJoin(subscription, eq(subscription.barId, bar.id))
          .where(sql`${bar.plan} IS DISTINCT FROM ${expectedSearchPlan}`)
          .orderBy(sql`${bar.createdAt} DESC`)
          .limit(PEDE_LIMIT),
        db
          .select({
            id: bar.id,
            name: bar.name,
            currentPeriodEnd: subscription.currentPeriodEnd,
            upcomingGames
          })
          .from(bar)
          .innerJoin(subscription, eq(subscription.barId, bar.id))
          .where(
            and(
              eq(bar.isActive, true),
              trialEndingThisWeek,
              sql`COALESCE(${spDaysUntilEnd}, 0) <= 0`
            )
          )
          .orderBy(sql`${subscription.currentPeriodEnd} ASC NULLS FIRST`)
          .limit(PEDE_LIMIT),
        // Os que acabam depois de hoje, ainda nesta semana: contados aqui, e
        // não pela diferença com o card do topo (a lista de hoje tem teto).
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(bar)
          .innerJoin(subscription, eq(subscription.barId, bar.id))
          .where(
            and(
              eq(bar.isActive, true),
              trialEndingThisWeek,
              sql`COALESCE(${spDaysUntilEnd}, 0) > 0`
            )
          ),
        failedJobs(),
        reviewQueue(),
        stuckAiRuns()
      ])
    return {
      pastDue,
      drift,
      endingToday,
      endingLater: later?.n ?? 0,
      jobs,
      review,
      stuckAi
    }
  }),

  /**
   * "Coelhos": o que entrou por último. Conta nova e bar novo vêm do
   * `created_at`; assinatura vem do `updated_at` de `subscription`, que o
   * webhook regrava a cada evento do Stripe (renovação inclusive) — por isso a
   * linha diz em que pé a assinatura está, não o que mudou. Fica de fora a
   * linha nascida no cadastro e nunca mexida: o "bar novo" já conta.
   */
  coelhos: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(50).default(12) }))
    .query(async ({ input }) => {
      const [people, bars, subs] = await Promise.all([
        db
          .select({
            id: user.id,
            at: user.createdAt,
            name: user.name,
            role: user.role,
            cityName: user.searchCityName,
            cityUf: user.searchCityUf,
            radiusKm: user.searchRadiusKm
          })
          .from(user)
          .orderBy(sql`${user.createdAt} DESC`)
          .limit(input.limit),
        db
          .select({
            id: bar.id,
            at: bar.createdAt,
            name: bar.name,
            neighborhood: bar.neighborhood,
            city: bar.city,
            isActive: bar.isActive
          })
          .from(bar)
          .orderBy(sql`${bar.createdAt} DESC`)
          .limit(input.limit),
        db
          .select({
            id: subscription.id,
            barId: subscription.barId,
            at: subscription.updatedAt,
            barName: bar.name,
            plan: subscription.plan,
            status: subscription.status,
            stripe: sql<boolean>`${subscription.externalSubscriptionId} IS NOT NULL`,
            currentPeriodEnd: subscription.currentPeriodEnd
          })
          .from(subscription)
          .innerJoin(bar, eq(bar.id, subscription.barId))
          .where(
            sql`${subscription.updatedAt} > ${subscription.createdAt} + interval '1 minute'`
          )
          .orderBy(sql`${subscription.updatedAt} DESC`)
          .limit(input.limit)
      ])
      return [
        ...people.map((p) => ({ type: 'person' as const, ...p })),
        ...bars.map((b) => ({ type: 'bar' as const, ...b })),
        ...subs.map((s) => ({ type: 'subscription' as const, ...s }))
      ]
        .sort((a, b) => b.at.getTime() - a.at.getTime())
        .slice(0, input.limit)
    }),

  /**
   * ⌘K: pessoa por nome, e-mail, id ou cliente do Stripe (`cus_…`, que o
   * plugin grava em `user.stripe_customer_id`); bar por nome, id ou pelo
   * cliente do dono.
   */
  search: adminProcedure
    .input(z.object({ q: z.string().trim().min(1).max(255) }))
    .query(async ({ input }) => {
      const pattern = `%${escapeLike(input.q)}%`
      const [people, bars] = await Promise.all([
        db
          .select({
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role
          })
          .from(user)
          .where(
            or(
              sql`${user.name} ILIKE ${pattern} ESCAPE '\\'`,
              sql`${user.email} ILIKE ${pattern} ESCAPE '\\'`,
              eq(user.id, input.q),
              eq(user.stripeCustomerId, input.q)
            )
          )
          .orderBy(sql`${user.createdAt} DESC`)
          .limit(SEARCH_LIMIT),
        db
          .select({
            id: bar.id,
            name: bar.name,
            neighborhood: bar.neighborhood,
            city: bar.city,
            isActive: bar.isActive
          })
          .from(bar)
          .innerJoin(user, eq(user.id, bar.userId))
          .where(
            or(
              sql`${bar.name} ILIKE ${pattern} ESCAPE '\\'`,
              eq(bar.id, input.q),
              eq(user.stripeCustomerId, input.q)
            )
          )
          .orderBy(sql`${bar.createdAt} DESC`)
          .limit(SEARCH_LIMIT)
      ])
      return { people, bars }
    })
})
