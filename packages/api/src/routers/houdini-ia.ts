import { and, db, eq, isNull, type SQL, sql } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import {
  aiOverride,
  aiRun,
  aiTranscript
} from '@findsports_oficial/db/schema/ai'
import { user } from '@findsports_oficial/db/schema/auth'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import { aiGatewayId } from '../lib/ai/binding'
import type { ChatEvent } from '../lib/ai/events'
import { type AiLimits, brasiliaWindows } from '../lib/ai/limits'
import { CHAT_MODELS, RECOMMENDER_MODELS } from '../lib/ai/models'
import {
  hadOverride,
  OVERRIDE_FEATURES,
  OVERRIDE_VARIANTS,
  type OverrideFeature
} from '../lib/ai/overrides'
import {
  AI_PERIODS,
  type AiPeriod,
  brasiliaDays,
  conversionDiff,
  MIN_CONVERSATIONS,
  MIN_OUTCOMES,
  monthProjection,
  periodStart,
  recommenderStops
} from '../lib/ai/report'
import { calledModel } from '../lib/ai/run'
import type { ToolTrace } from '../lib/ai/transcript'
import { getAppConfig } from '../lib/app-config'
import { visit } from '../lib/visits'

/*
 * A tela "IA" do Houdini: o que os testes de IA (WEB-424) gastam e rendem,
 * lido de `ai_run` e `ai_action`. Só números: o texto das conversas não é
 * guardado (a política de privacidade promete). O que muda (ligar, pesos,
 * limites) vai pelo `appConfig.set`, que valida e escreve no Grimório.
 */

/** Conversa: mensagens da mesma pessoa no mesmo braço, sem pausa maior. */
const CONVERSATION_GAP = sql`interval '30 minutes'`
/** Ação que conta como conversão: até 24 h depois da resposta. */
const CONVERSION_WINDOW = sql`interval '24 hours'`
// ponytail: gráfico e listas com teto fixo; paginar se a IA crescer.
const CHART_MAX_DAYS = 92
const TOP_LIMIT = 10

const TZ = sql`'America/Sao_Paulo'`

const since = (start: Date | null, column = sql`r.created_at`): SQL =>
  start ? sql`${column} >= ${start}` : sql`true`

type VariantRow = {
  variant: string
  people: number
  messages: number
  useful: number
  errors: number
  timeouts: number
  deviated: number
  thumbs_up: number
  thumbs_down: number
  p50: number | null
  p95: number | null
  tokens_in: number
  tokens_out: number
  cost: number
  conversations: number
  conversions: number
}

/**
 * Números de cada braço de um teste no período. Conversa abre quando a
 * mensagem anterior da pessoa no braço veio há mais de 30 minutos; converte
 * quando uma resposta dela teve ação (abrir bar, "Vou assistir", rota) em até
 * 24 h. Tempo só das que responderam (ok ou desvio).
 */
async function readVariants(
  feature: 'chat' | 'recommender',
  start: Date | null
) {
  const result = await db.execute<VariantRow>(sql`
    WITH runs AS (
      SELECT r.*,
        coalesce(r.user_id, r.run_id) AS who,
        EXISTS (
          SELECT 1 FROM ai_action a
          WHERE a.run_id = r.run_id
            AND a.created_at <= r.created_at + ${CONVERSION_WINDOW}
        ) AS acted,
        CASE WHEN r.created_at - lag(r.created_at) OVER w <= ${CONVERSATION_GAP}
          THEN 0 ELSE 1 END AS opens
      FROM ai_run r
      WHERE r.feature = ${feature} AND ${since(start)}
        AND NOT ${hadOverride(feature, start, sql`r.user_id`)}
      WINDOW w AS (PARTITION BY r.variant, coalesce(r.user_id, r.run_id) ORDER BY r.created_at)
    ),
    numbered AS (
      SELECT *, sum(opens) OVER (
        PARTITION BY variant, who ORDER BY created_at ROWS UNBOUNDED PRECEDING
      ) AS conversation
      FROM runs
    ),
    conversations AS (
      SELECT variant, count(*)::int AS conversations,
        count(*) FILTER (WHERE converted)::int AS conversions
      FROM (
        SELECT variant, who, conversation, bool_or(acted) AS converted
        FROM numbered GROUP BY 1, 2, 3
      ) c
      GROUP BY 1
    )
    SELECT r.variant,
      count(DISTINCT r.user_id)::int AS people,
      count(*)::int AS messages,
      count(*) FILTER (WHERE r.useful)::int AS useful,
      count(*) FILTER (WHERE r.status = 'error')::int AS errors,
      count(*) FILTER (WHERE r.status = 'timeout')::int AS timeouts,
      count(*) FILTER (
        WHERE r.served_model IS NOT NULL AND r.served_model <> r.assigned_model
      )::int AS deviated,
      count(*) FILTER (WHERE r.feedback = 1)::int AS thumbs_up,
      count(*) FILTER (WHERE r.feedback = -1)::int AS thumbs_down,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms)
        FILTER (WHERE r.status IN ('ok', 'fallback')) AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY r.latency_ms)
        FILTER (WHERE r.status IN ('ok', 'fallback')) AS p95,
      coalesce(sum(r.tokens_in), 0)::int AS tokens_in,
      coalesce(sum(r.tokens_out), 0)::int AS tokens_out,
      coalesce(sum(r.cost_usd), 0)::float8 AS cost,
      coalesce(max(c.conversations), 0)::int AS conversations,
      coalesce(max(c.conversions), 0)::int AS conversions
    FROM runs r
    LEFT JOIN conversations c ON c.variant = r.variant
    GROUP BY r.variant
  `)
  return new Map(result.rows.map((row) => [row.variant, row]))
}

/** Conversão do recomendador: até 7 dias depois da rodada (ticket). */
const RECOMMENDER_WINDOW = sql`interval '7 days'`

type RecommenderRow = {
  variant: string
  people: number
  converted: number
  rounds: number
  fell_back: number
  errors: number
  timeouts: number
  shown: number
  passed: number
  p50: number | null
  p95: number | null
  cost: number
}

/**
 * Números do teste A × C do recomendador (WEB-426) no período, pelo braço
 * sorteado. Uma rodada é a linha de `ai_run` com a rodada do dia de mesmo
 * `run_id` (a que perdeu a corrida de duas aberturas fica fora). Converte a
 * pessoa com Curti, rota, telefone, WhatsApp ou "Vou assistir" num card da
 * rodada, ou visita (código validado ou check-in) num bar dela, em até 7
 * dias. Cair no controle é erro ou demora no C.
 */
async function readRecommender(start: Date | null) {
  const result = await db.execute<RecommenderRow>(sql`
    WITH rounds AS (
      SELECT r.*, rr.items,
        EXISTS (
          SELECT 1 FROM recommendation_event e
          WHERE e.run_id = r.run_id
            AND e.type IN ('favorite', 'directions_opened', 'phone_clicked', 'whatsapp_opened', 'attend')
            AND e.occurred_at <= r.created_at + ${RECOMMENDER_WINDOW}
        ) OR EXISTS (
          SELECT 1 FROM ${visit}
          WHERE visit.user_id = r.user_id
            AND visit.visited_at >= r.created_at
            AND visit.visited_at <= r.created_at + ${RECOMMENDER_WINDOW}
            AND visit.bar_id IN (
              SELECT item->>'barId' FROM jsonb_array_elements(rr.items) item
            )
        ) AS converted,
        (
          SELECT count(*) FROM recommendation_event e
          WHERE e.run_id = r.run_id AND e.type = 'dismiss'
        ) AS passes
      FROM ai_run r
      JOIN recommendation_round rr ON rr.run_id = r.run_id
      WHERE r.feature = 'recommender' AND ${since(start)}
        AND NOT ${hadOverride('recommender', start, sql`r.user_id`)}
    )
    SELECT variant,
      count(DISTINCT user_id)::int AS people,
      count(DISTINCT user_id) FILTER (WHERE converted)::int AS converted,
      count(*)::int AS rounds,
      count(*) FILTER (WHERE status IN ('error', 'timeout'))::int AS fell_back,
      count(*) FILTER (WHERE status = 'error')::int AS errors,
      count(*) FILTER (WHERE status = 'timeout')::int AS timeouts,
      coalesce(sum(jsonb_array_length(items)), 0)::int AS shown,
      coalesce(sum(passes), 0)::int AS passed,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms)
        FILTER (WHERE status = 'ok' AND served_model IS NOT NULL) AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)
        FILTER (WHERE status = 'ok' AND served_model IS NOT NULL) AS p95,
      coalesce(sum(cost_usd), 0)::float8 AS cost
    FROM rounds
    GROUP BY variant
  `)
  return new Map(result.rows.map((row) => [row.variant, row]))
}

/** O braço do recomendador como a tela mostra, zerado sem rodada. */
function recommenderArm(
  variant: 'a' | 'c',
  weight: number,
  row: RecommenderRow | undefined
) {
  const share = (n: number, of: number) => (of ? n / of : null)
  const people = row?.people ?? 0
  const converted = row?.converted ?? 0
  const rounds = row?.rounds ?? 0
  const cost = row?.cost ?? 0
  return {
    variant,
    model: variant === 'a' ? null : RECOMMENDER_MODELS.c,
    weight,
    people,
    converted,
    conversionRate: share(converted, people),
    rounds,
    fellBack: row?.fell_back ?? 0,
    fellBackRate: share(row?.fell_back ?? 0, rounds),
    errors: row?.errors ?? 0,
    timeouts: row?.timeouts ?? 0,
    shown: row?.shown ?? 0,
    passed: row?.passed ?? 0,
    passRate: share(row?.passed ?? 0, row?.shown ?? 0),
    p50Ms: row?.p50 ?? null,
    p95Ms: row?.p95 ?? null,
    costUsd: cost,
    costPer1000Rounds: rounds ? (cost / rounds) * 1000 : null,
    costPerConversion: converted ? cost / converted : null
  }
}

/** O braço com o que a tela mostra, zerado se não rodou no período. */
function arm(
  variant: string,
  model: string | null,
  weight: number,
  row: VariantRow | undefined
) {
  const r = row ?? null
  const messages = r?.messages ?? 0
  const useful = r?.useful ?? 0
  const conversions = r?.conversions ?? 0
  const cost = r?.cost ?? 0
  const rated = (r?.thumbs_up ?? 0) + (r?.thumbs_down ?? 0)
  const share = (n: number, of: number) => (of ? n / of : null)
  return {
    variant,
    model,
    weight,
    people: r?.people ?? 0,
    conversations: r?.conversations ?? 0,
    messages,
    useful,
    usefulRate: share(useful, messages),
    errors: r?.errors ?? 0,
    timeouts: r?.timeouts ?? 0,
    deviated: r?.deviated ?? 0,
    deviatedRate: share(r?.deviated ?? 0, messages),
    thumbsUp: r?.thumbs_up ?? 0,
    thumbsDown: r?.thumbs_down ?? 0,
    thumbsUpRate: share(r?.thumbs_up ?? 0, rated),
    conversions,
    conversionRate: share(conversions, r?.conversations ?? 0),
    p50Ms: r?.p50 ?? null,
    p95Ms: r?.p95 ?? null,
    tokensIn: r?.tokens_in ?? 0,
    tokensOut: r?.tokens_out ?? 0,
    costUsd: cost,
    costPerUseful: useful ? cost / useful : null,
    costPerConversion: conversions ? cost / conversions : null
  }
}

type LimitHits = {
  chat_day: number
  chat_month: number
  calls_day: number
  cost_month: number
}

/**
 * Quantas pessoas chegaram a cada limite no período, pelos limites de agora.
 * Os de mês olham o mês inteiro em que o período começa: chegar a 100 no mês
 * não acontece num dia só. Pedido barrado não vira linha, então isto conta
 * quem chegou ao limite, não quantas vezes bateu nele.
 */
async function readLimitHits(start: Date | null, limits: AiLimits) {
  const monthFrom = start ? brasiliaWindows(start).monthStart : null
  const result = await db.execute<LimitHits>(sql`
    WITH days AS (
      SELECT r.user_id, ((r.created_at AT TIME ZONE ${TZ})::date) AS day,
        count(*) FILTER (WHERE ${calledModel}) AS calls,
        count(*) FILTER (WHERE r.feature = 'chat' AND r.useful) AS chat
      FROM ai_run r
      WHERE r.user_id IS NOT NULL AND ${since(start)}
      GROUP BY 1, 2
    ),
    months AS (
      SELECT r.user_id, date_trunc('month', r.created_at AT TIME ZONE ${TZ}) AS month,
        count(*) FILTER (WHERE r.feature = 'chat' AND r.useful) AS chat,
        sum(r.cost_usd) AS cost
      FROM ai_run r
      WHERE r.user_id IS NOT NULL AND ${since(monthFrom)}
      GROUP BY 1, 2
    )
    SELECT
      (SELECT count(DISTINCT user_id) FROM days WHERE chat >= ${limits.chatDailyMessages})::int AS chat_day,
      (SELECT count(DISTINCT user_id) FROM days WHERE calls >= ${limits.userDailyCalls})::int AS calls_day,
      (SELECT count(DISTINCT user_id) FROM months WHERE chat >= ${limits.chatMonthlyMessages})::int AS chat_month,
      (SELECT count(DISTINCT user_id) FROM months WHERE cost >= ${limits.userMonthlyUsd})::int AS cost_month
  `)
  const row = result.rows[0]
  return {
    chatDay: row?.chat_day ?? 0,
    chatMonth: row?.chat_month ?? 0,
    callsDay: row?.calls_day ?? 0,
    costMonth: row?.cost_month ?? 0
  }
}

/** Gasto e chamadas por dia de Brasília, com os dias sem chamada zerados. */
async function readDaily(start: Date | null, now: Date) {
  const result = await db.execute<{ day: string; cost: number; runs: number }>(
    sql`
      SELECT to_char((r.created_at AT TIME ZONE ${TZ})::date, 'YYYY-MM-DD') AS day,
        coalesce(sum(r.cost_usd), 0)::float8 AS cost, count(*)::int AS runs
      FROM ai_run r
      WHERE ${since(start)}
      GROUP BY 1 ORDER BY 1
    `
  )
  const byDay = new Map(result.rows.map((row) => [row.day, row]))
  const first = result.rows[0]?.day
  const from = start ?? (first ? new Date(`${first}T12:00:00-03:00`) : now)
  return brasiliaDays(from, now)
    .slice(-CHART_MAX_DAYS)
    .map((day) => ({
      day,
      costUsd: byDay.get(day)?.cost ?? 0,
      runs: byDay.get(day)?.runs ?? 0
    }))
}

type Spender = {
  user_id: string
  name: string | null
  email: string | null
  cost: number
  calls: number
  chat: number
}

/** Quem mais gastou no mês e quem mais chamou hoje (para achar abuso). */
async function readTop(now: Date) {
  const w = brasiliaWindows(now)
  const top = (from: Date, order: SQL) =>
    db.execute<Spender>(sql`
      SELECT r.user_id, u.name, u.email,
        coalesce(sum(r.cost_usd), 0)::float8 AS cost,
        count(*)::int AS calls,
        count(*) FILTER (WHERE r.feature = 'chat' AND r.useful)::int AS chat
      FROM ai_run r
      LEFT JOIN "user" u ON u.id = r.user_id
      WHERE r.user_id IS NOT NULL AND r.created_at >= ${from}
      GROUP BY r.user_id, u.name, u.email
      ORDER BY ${order}, r.user_id
      LIMIT ${TOP_LIMIT}
    `)
  const [month, today] = await Promise.all([
    top(w.monthStart, sql`cost DESC`),
    top(w.dayStart, sql`calls DESC`)
  ])
  const shape = (row: Spender) => ({
    userId: row.user_id,
    name: row.name,
    email: row.email,
    costUsd: row.cost,
    calls: row.calls,
    chat: row.chat
  })
  return { month: month.rows.map(shape), today: today.rows.map(shape) }
}

/**
 * Quantas pessoas cada teste deixou de fora no período por exceção do
 * Houdini (`hadOverride`): a tela diz o número ao lado do veredito.
 */
async function readExcluded(start: Date | null) {
  const result = await db.execute<{ chat: number; recommender: number }>(sql`
    SELECT
      count(DISTINCT r.user_id) FILTER (
        WHERE r.feature = 'chat' AND ${hadOverride('chat', start, sql`r.user_id`)}
      )::int AS chat,
      count(DISTINCT r.user_id) FILTER (
        WHERE r.feature = 'recommender' AND ${hadOverride('recommender', start, sql`r.user_id`)}
      )::int AS recommender
    FROM ai_run r
    WHERE r.user_id IS NOT NULL AND ${since(start)}
  `)
  return {
    chat: result.rows[0]?.chat ?? 0,
    recommender: result.rows[0]?.recommender ?? 0
  }
}

export type LimitKind = 'cost_month' | 'chat_month' | 'chat_day' | 'calls_day'

/**
 * Quem chegou a um limite hoje, qual e quando: a primeira chamada em que a
 * soma da pessoa (no dia ou no mês de Brasília) alcançou o limite de agora.
 * Quem já estava no limite do mês desde antes não entra.
 */
async function readLimitedToday(now: Date, limits: AiLimits) {
  const w = brasiliaWindows(now)
  const result = await db.execute<{
    user_id: string
    name: string | null
    kind: LimitKind
    at: string
  }>(sql`
    WITH runs AS (
      SELECT r.user_id, r.created_at,
        sum(r.cost_usd) OVER w AS cost_month,
        count(*) FILTER (WHERE r.feature = 'chat' AND r.useful) OVER w AS chat_month,
        count(*) FILTER (
          WHERE r.feature = 'chat' AND r.useful AND r.created_at >= ${w.dayStart}
        ) OVER w AS chat_day,
        count(*) FILTER (
          WHERE ${calledModel} AND r.created_at >= ${w.dayStart}
        ) OVER w AS calls_day
      FROM ai_run r
      WHERE r.user_id IS NOT NULL AND r.created_at >= ${w.monthStart}
      WINDOW w AS (PARTITION BY r.user_id ORDER BY r.created_at, r.run_id)
    ),
    hits AS (
      SELECT user_id, 'cost_month' AS kind, min(created_at) AS at FROM runs
        WHERE cost_month >= ${limits.userMonthlyUsd} GROUP BY 1
      UNION ALL
      SELECT user_id, 'chat_month', min(created_at) FROM runs
        WHERE chat_month >= ${limits.chatMonthlyMessages} GROUP BY 1
      UNION ALL
      SELECT user_id, 'chat_day', min(created_at) FROM runs
        WHERE chat_day >= ${limits.chatDailyMessages} GROUP BY 1
      UNION ALL
      SELECT user_id, 'calls_day', min(created_at) FROM runs
        WHERE calls_day >= ${limits.userDailyCalls} GROUP BY 1
    ),
    first_hit AS (
      SELECT DISTINCT ON (user_id) user_id, kind, at FROM hits
      WHERE at >= ${w.dayStart}
      ORDER BY user_id, at
    )
    SELECT f.user_id, u.name, f.kind, f.at
    FROM first_hit f
    LEFT JOIN "user" u ON u.id = f.user_id
    ORDER BY f.at DESC, f.user_id
    LIMIT ${TOP_LIMIT * 5}
  `)
  return result.rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    kind: row.kind,
    at: new Date(row.at).toISOString()
  }))
}

/** As exceções vivas (sem remover e dentro do prazo), as mais novas primeiro. */
async function readOverrides(now: Date) {
  const result = await db.execute<{
    id: string
    user_id: string
    name: string | null
    email: string | null
    feature: OverrideFeature
    rule: 'off' | 'variant'
    variant: string | null
    expires_at: string | null
    reason: string
    created_by_name: string | null
    created_at: string
  }>(sql`
    SELECT o.id, o.user_id, u.name, u.email, o.feature, o.rule, o.variant,
      o.expires_at, o.reason, o.created_by_name, o.created_at
    FROM ai_override o
    JOIN "user" u ON u.id = o.user_id
    WHERE o.revoked_at IS NULL AND (o.expires_at IS NULL OR o.expires_at > ${now})
    ORDER BY o.created_at DESC, o.id
  `)
  return result.rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    name: row.name,
    email: row.email,
    feature: row.feature,
    rule: row.rule,
    variant: row.variant,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    reason: row.reason,
    createdByName: row.created_by_name,
    createdAt: new Date(row.created_at).toISOString()
  }))
}

const OVERRIDE_DAYS = [7, 30] as const

const MODELS = [
  ...new Set([
    ...Object.values(CHAT_MODELS),
    ...Object.values(RECOMMENDER_MODELS)
  ])
]

export const houdiniIaRouter = router({
  overview: adminProcedure
    .input(z.object({ period: z.enum(AI_PERIODS).default('7d') }))
    .query(async ({ input }) => {
      const now = new Date()
      const period: AiPeriod = input.period
      const start = periodStart(period, now)
      const w = brasiliaWindows(now)
      const [enabled, recommenderOn, limits, weights] = await Promise.all([
        getAppConfig('ai.enabled'),
        getAppConfig('ai.recommender_enabled'),
        getAppConfig('ai.limits'),
        getAppConfig('ai.variant_weights')
      ])
      const [
        monthResult,
        chat,
        recommender,
        recommenderEver,
        hits,
        daily,
        top,
        excluded,
        limitedToday
      ] = await Promise.all([
        db.execute<{ cost: number }>(sql`
          SELECT coalesce(sum(cost_usd), 0)::float8 AS cost FROM ai_run
          WHERE created_at >= ${w.monthStart} AND created_at < ${w.nextMonth}
        `),
        readVariants('chat', start),
        readRecommender(start),
        db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM ai_run WHERE feature = 'recommender'`
        ),
        readLimitHits(start, limits),
        readDaily(start, now),
        readTop(now),
        readExcluded(start),
        readLimitedToday(now, limits)
      ])
      const monthSpent = monthResult.rows[0]?.cost ?? 0
      const chatArms = (['a', 'b'] as const).map((v) =>
        arm(v, CHAT_MODELS[v], weights.chat[v], chat.get(v))
      )
      const recA = recommenderArm(
        'a',
        weights.recommender.a,
        recommender.get('a')
      )
      const recC = recommenderArm(
        'c',
        weights.recommender.c,
        recommender.get('c')
      )
      const blocked = monthSpent >= limits.monthlyBudgetUsd
      const [chatA, chatB] = chatArms as [
        (typeof chatArms)[number],
        (typeof chatArms)[number]
      ]
      return {
        period,
        start: start?.toISOString() ?? null,
        status: {
          enabled,
          gatewayId: aiGatewayId(),
          limits,
          month: {
            spentUsd: monthSpent,
            budgetUsd: limits.monthlyBudgetUsd,
            share: monthSpent / limits.monthlyBudgetUsd,
            projectionUsd: monthProjection(monthSpent, now),
            blocked
          },
          daily,
          hits,
          limitedToday
        },
        chat: {
          arms: chatArms,
          conversion: conversionDiff(chatA, chatB),
          excluded: excluded.chat,
          minimum: { conversations: MIN_CONVERSATIONS, outcomes: MIN_OUTCOMES }
        },
        recommender: {
          enabled: recommenderOn,
          live: (recommenderEver.rows[0]?.n ?? 0) > 0,
          excluded: excluded.recommender,
          arms: [recA, recC],
          conversion: conversionDiff(
            { conversations: recA.people, conversions: recA.converted },
            { conversations: recC.people, conversions: recC.converted },
            ['A', 'C']
          ),
          stops: recommenderStops(
            {
              rounds: recA.rounds,
              fellBack: recA.fellBack,
              shown: recA.shown,
              passed: recA.passed
            },
            {
              rounds: recC.rounds,
              fellBack: recC.fellBack,
              shown: recC.shown,
              passed: recC.passed
            },
            blocked
          )
        },
        top: { ...top, limits }
      }
    }),

  /** As últimas execuções, sem texto de conversa (não é guardado). */
  runs: adminProcedure
    .input(
      z.object({
        feature: z.enum(['chat', 'recommender']).optional(),
        variant: z.enum(['a', 'b', 'c']).optional(),
        model: z.string().max(80).optional(),
        status: z.enum(aiRun.status.enumValues).optional(),
        /** Só erro e demora ("Só falhas"). */
        failed: z.boolean().optional(),
        userId: z.string().max(255).optional(),
        period: z.enum(AI_PERIODS).optional(),
        limit: z.number().int().min(1).max(200).default(50)
      })
    )
    .query(async ({ input }) => {
      const where: SQL[] = [sql`true`]
      if (input.period) where.push(since(periodStart(input.period, new Date())))
      if (input.userId) where.push(sql`r.user_id = ${input.userId}`)
      if (input.failed) where.push(sql`r.status IN ('error', 'timeout')`)
      if (input.feature) where.push(sql`r.feature = ${input.feature}`)
      if (input.variant) where.push(sql`r.variant = ${input.variant}`)
      if (input.status) where.push(sql`r.status = ${input.status}`)
      if (input.model)
        where.push(
          sql`(r.assigned_model = ${input.model} OR r.served_model = ${input.model})`
        )
      const result = await db.execute<{
        run_id: string
        created_at: string
        feature: 'chat' | 'recommender'
        variant: string
        assigned_model: string
        served_model: string | null
        status: (typeof aiRun.status.enumValues)[number]
        latency_ms: number
        tokens_in: number
        tokens_out: number
        cost: number
        useful: boolean
        feedback: number | null
        actions: number
        action_kinds: string[]
        user_id: string | null
        user_name: string | null
        user_email: string | null
        has_transcript: boolean
      }>(sql`
        SELECT r.run_id, r.created_at, r.feature, r.variant, r.assigned_model,
          r.served_model, r.status, r.latency_ms, r.tokens_in, r.tokens_out,
          r.cost_usd::float8 AS cost, r.useful, r.feedback,
          (SELECT count(*)::int FROM ai_action a WHERE a.run_id = r.run_id) AS actions,
          (
            SELECT coalesce(array_agg(DISTINCT a.kind), '{}')
            FROM ai_action a WHERE a.run_id = r.run_id
          ) AS action_kinds,
          r.user_id, u.name AS user_name, u.email AS user_email,
          EXISTS (
            SELECT 1 FROM ai_transcript t WHERE t.run_id = r.run_id
          ) AS has_transcript
        FROM ai_run r
        LEFT JOIN "user" u ON u.id = r.user_id
        WHERE ${sql.join(where, sql` AND `)}
        ORDER BY r.created_at DESC, r.run_id
        LIMIT ${input.limit}
      `)
      return {
        models: MODELS,
        rows: result.rows.map((r) => ({
          runId: r.run_id,
          createdAt: new Date(r.created_at).toISOString(),
          feature: r.feature,
          variant: r.variant,
          assignedModel: r.assigned_model,
          servedModel: r.served_model,
          status: r.status,
          latencyMs: r.latency_ms,
          tokensIn: r.tokens_in,
          tokensOut: r.tokens_out,
          costUsd: r.cost,
          useful: r.useful,
          feedback: r.feedback,
          actions: r.actions,
          actionKinds: r.action_kinds,
          userId: r.user_id,
          userName: r.user_name,
          userEmail: r.user_email,
          hasTranscript: r.has_transcript
        }))
      }
    }),

  /**
   * A conversa inteira de uma rodada do chat, gravada só para as contas de
   * teste (`lib/ai/transcript.ts`): pedido, eventos na ordem e ferramentas.
   */
  transcript: adminProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .query(async ({ input }) => {
      const row = await db.query.aiTranscript.findFirst({
        where: eq(aiTranscript.runId, input.runId)
      })
      if (!row) throw new TRPCError({ code: 'NOT_FOUND' })
      return {
        runId: row.runId,
        createdAt: row.createdAt.toISOString(),
        request: row.request as Record<string, unknown>,
        events: row.events as ChatEvent[],
        tools: row.tools as ToolTrace[]
      }
    }),

  /** As exceções por pessoa que valem agora. */
  overrides: adminProcedure.query(() => readOverrides(new Date())),

  /**
   * Cria a exceção de uma pessoa numa função: desligar a IA ou fixar o
   * braço, por 7 ou 30 dias ou sem prazo, com motivo. A anterior viva da
   * mesma pessoa e função é encerrada junto. Fica no Grimório.
   */
  createOverride: adminProcedure
    .input(
      z
        .object({
          userId: z.string().max(255).optional(),
          email: z.string().trim().toLowerCase().email().max(255).optional(),
          feature: z.enum(OVERRIDE_FEATURES),
          rule: z.enum(['off', 'variant']),
          variant: z.enum(['a', 'b', 'c']).optional(),
          days: z
            .union([z.literal(OVERRIDE_DAYS[0]), z.literal(OVERRIDE_DAYS[1])])
            .nullable(),
          reason: z.string().trim().min(3).max(200)
        })
        .refine((v) => Boolean(v.userId) !== Boolean(v.email), {
          message: 'Diga a pessoa pelo id ou pelo e-mail.'
        })
        .refine(
          (v) =>
            v.rule === 'off'
              ? v.variant === undefined
              : (OVERRIDE_VARIANTS[v.feature] as readonly string[]).includes(
                  v.variant ?? ''
                ),
          { message: 'Esse braço não existe nesta função.' }
        )
    )
    .mutation(async ({ input, ctx }) => {
      const [target] = await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(
          input.userId
            ? eq(user.id, input.userId)
            : eq(user.email, input.email ?? '')
        )
      if (!target)
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Nenhuma conta com esse e-mail.'
        })
      const now = new Date()
      const expiresAt = input.days
        ? new Date(now.getTime() + input.days * 86_400_000)
        : null
      const variant = input.rule === 'variant' ? (input.variant ?? null) : null
      return db.transaction(async (tx) => {
        // Uma exceção por pessoa e função: duas criações ao mesmo tempo saem
        // uma depois da outra, e a segunda revoga a primeira.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${`ai_override:${target.id}:${input.feature}`}))`
        )
        const [previous] = await tx
          .update(aiOverride)
          .set({ revokedAt: now })
          .where(
            and(
              eq(aiOverride.userId, target.id),
              eq(aiOverride.feature, input.feature),
              isNull(aiOverride.revokedAt)
            )
          )
          .returning()
        const [row] = await tx
          .insert(aiOverride)
          .values({
            userId: target.id,
            feature: input.feature,
            rule: input.rule,
            variant,
            expiresAt,
            reason: input.reason,
            createdBy: ctx.session.user.id,
            createdByName: ctx.session.user.name
          })
          .returning({ id: aiOverride.id })
        const live =
          previous && (!previous.expiresAt || previous.expiresAt > now)
        await recordAdminAction(
          {
            kind: 'ai.override',
            actorId: ctx.session.user.id,
            actorName: ctx.session.user.name,
            targetType: 'user',
            targetId: target.id,
            targetLabel: target.name || target.email,
            before: live ? overrideSnapshot(previous) : null,
            after: {
              feature: input.feature,
              rule: input.rule,
              variant,
              expiresAt: expiresAt?.toISOString() ?? null
            },
            detail: { reason: input.reason }
          },
          tx
        )
        return {
          id: row?.id ?? null,
          expiresAt: expiresAt?.toISOString() ?? null
        }
      })
    }),

  /** Remove a exceção na hora (fica registrada para o relatório e o Grimório). */
  removeOverride: adminProcedure
    .input(z.object({ id: z.string().max(255) }))
    .mutation(async ({ input, ctx }) =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .update(aiOverride)
          .set({ revokedAt: new Date() })
          .where(and(eq(aiOverride.id, input.id), isNull(aiOverride.revokedAt)))
          .returning()
        if (!row)
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Essa exceção já não vale.'
          })
        const [target] = await tx
          .select({ name: user.name, email: user.email })
          .from(user)
          .where(eq(user.id, row.userId))
        await recordAdminAction(
          {
            kind: 'ai.override',
            actorId: ctx.session.user.id,
            actorName: ctx.session.user.name,
            targetType: 'user',
            targetId: row.userId,
            targetLabel: target?.name || target?.email || row.userId,
            before: overrideSnapshot(row),
            after: null,
            detail: { reason: row.reason }
          },
          tx
        )
        return { ok: true as const }
      })
    )
})

function overrideSnapshot(row: typeof aiOverride.$inferSelect) {
  return {
    feature: row.feature,
    rule: row.rule,
    variant: row.variant,
    expiresAt: row.expiresAt?.toISOString() ?? null
  }
}
