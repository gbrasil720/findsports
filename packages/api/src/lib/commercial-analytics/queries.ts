import type { SubscriptionPlan } from '@findsports_oficial/db'
import { db, eq, sql } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  brasiliaDaySql,
  eventEndSql
} from '@findsports_oficial/db/event-window-sql'
import { bar } from '@findsports_oficial/db/schema/platform'
import { TRPCError } from '@trpc/server'
import { brasiliaWindows } from '../ai/limits'
import { getCurrentPlan } from '../current-plan'
import { gameTitle } from '../game-participants'
import { utcIso } from '../utc-timestamp'
import { buildEventComparison } from './comparison'
import { getAnalyticsPlan } from './entitlements'
import type {
  AnalyticsComparisonMode,
  AnalyticsLimitation,
  AnalyticsOverview,
  ComparisonMetric,
  DailyDataPoint,
  EventAnalyticsResponse,
  EventAnalyticsRow,
  EventAnalyticsSnapshot,
  EventComparisonTarget
} from './types'
import { pctChange } from './types'

/**
 * Resolve bar ID and subscription plan from user ID.
 * Single source for bar+plan resolution — used by all analytics procedures.
 */
export async function resolveBarAndPlan(userId: string): Promise<{
  barId: string
  plan: SubscriptionPlan
  /** O plano vigente, nulo no plano parado (`getCurrentPlan`). */
  currentPlan: SubscriptionPlan | null
}> {
  const row = await db.query.bar.findFirst({
    where: eq(bar.userId, userId),
    columns: { id: true },
    with: {
      subscription: {
        columns: { plan: true, status: true, currentPeriodEnd: true }
      }
    }
  })

  if (!row) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Bar não encontrado'
    })
  }

  return {
    barId: row.id,
    plan: getAnalyticsPlan(row.subscription),
    currentPlan: getCurrentPlan(row.subscription ?? null)
  }
}

/** Uma linha por dia, com os tipos já separados. */
type DailyRow = {
  date: string
  profile_view: number
  directions_opened: number
  phone_clicked: number
  whatsapp_opened: number
  high_intent: number
  classic_exposure: number
  classic_click: number
}

/**
 * Uma linha do rollup diário finalizado que substitui um dia podado (WEB-98).
 * A poda apaga o dia inteiro de um bar (ESC-10), então um dia finalizado sem
 * evento bruto é exatamente um dia podado — e é o único caso em que o rollup
 * entra como origem nas leituras.
 */
type RollupDailyRow = {
  date: string
  unique_visitors: number
  interested_people: number
  profile_views: number
  directions_opened: number
  phone_clicked: number
  whatsapp_opened: number
  classic_exposures: number
  classic_clicks: number
}

/**
 * Preenche os dias sem evento com zero. O gráfico precisa da série contínua;
 * o banco só devolve os dias que existem.
 */
function fillGaps(
  rows: DailyRow[],
  field: keyof Omit<DailyRow, 'date'>,
  start: Date,
  end: Date
): DailyDataPoint[] {
  const porDia = new Map(rows.map((r) => [r.date, Number(r[field] ?? 0)]))
  const series: DailyDataPoint[] = []
  const cursor = new Date(start)
  const limite = new Date(end)
  while (cursor <= limite) {
    const dateStr = cursor.toISOString().slice(0, 10)
    series.push({ date: dateStr, value: porDia.get(dateStr) ?? 0 })
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return series
}

/**
 * Compute the previous period range given a current range.
 *
 * The previous period is the closed interval of the same duration ending
 * immediately before `from` (prevEnd = from - 1ms), so both ranges are
 * adjacent: no gap, no overlap, same number of instants covered. The old
 * implementation subtracted a whole calendar day from `from` to build
 * prevEnd and then subtracted the duration again, which skipped the day
 * right before the period (WEB-99).
 */
export function previousPeriodRange(
  from: Date,
  to: Date
): { start: Date; end: Date } {
  const durationMs = to.getTime() - from.getTime()
  const prevEnd = new Date(from.getTime() - 1)
  const prevStart = new Date(prevEnd.getTime() - durationMs)
  return { start: prevStart, end: prevEnd }
}

/**
 * Dias do período já podados: rollup diário finalizado sem evento bruto.
 *
 * A retenção (ESC-10/WEB-98) só apaga o dia inteiro de um bar e depois de
 * finalizar o rollup daquele dia. Então a ausência total de brutos num dia
 * finalizado é a assinatura exata de um dia podado — nenhum outro fluxo de
 * escrita produz esse estado. São esses dias que voltam pelo rollup em vez da
 * contagem exata sobre os brutos.
 */
async function buscarDiasPodados(
  barId: string,
  prev: { start: Date; end: Date },
  to: Date
): Promise<RollupDailyRow[]> {
  const result = await db.execute(sql`
    SELECT
      r.commercial_day::text AS date,
      r.unique_visitors,
      r.interested_people,
      r.profile_views,
      r.directions_opened,
      r.phone_clicked,
      r.whatsapp_opened,
      r.classic_exposures,
      r.classic_clicks
    FROM bar_commercial_daily_rollup r
    WHERE r.bar_id = ${barId}
      AND r.is_finalized = true
      AND r.commercial_day >= ${brasiliaDay(prev.start)}::date
      AND r.commercial_day <= ${brasiliaDay(to)}::date
      AND NOT EXISTS (
        SELECT 1
        FROM bar_commercial_event e
        WHERE e.bar_id = r.bar_id
          AND e.commercial_day = r.commercial_day
      )
    ORDER BY r.commercial_day
  `)

  return (
    result.rows as Array<{
      date: string
      unique_visitors: string
      interested_people: string
      profile_views: string
      directions_opened: string
      phone_clicked: string
      whatsapp_opened: string
      classic_exposures: string
      classic_clicks: string
    }>
  ).map((row) => ({
    date: row.date,
    unique_visitors: Number(row.unique_visitors),
    interested_people: Number(row.interested_people),
    profile_views: Number(row.profile_views),
    directions_opened: Number(row.directions_opened),
    phone_clicked: Number(row.phone_clicked),
    whatsapp_opened: Number(row.whatsapp_opened),
    classic_exposures: Number(row.classic_exposures),
    classic_clicks: Number(row.classic_clicks)
  }))
}

/**
 * GetMyAnalyticsOverview: aggregate analytics for a bar's date range.
 * Tenant-safe: bar_id derived from session.
 *
 * Duas origens, com o bruto sempre na frente:
 * - dias com evento bruto: os brutos são a fonte exata — contagens somáveis e
 *   contagens distintas do período inteiro, numa passagem só (ESC-07);
 * - dias podados (rollup finalizado sem evento bruto, WEB-98): o rollup diário
 *   finalizado substitui o bruto que a retenção apagou, para o período antigo
 *   continuar a aparecer no painel em vez de virar zero.
 *
 * A perda de precisão fica restrita às duas contagens distintas
 * (`unique_visitors` e `interested_people`) de um período que contenha dia
 * podado: o valor passa a ser o distinto de cada dia somado — quem voltou em
 * dois dias entra duas vezes, inclusive no limite entre dia bruto e dia
 * podado. Enquanto o período inteiro ainda tem bruto (o caso comum hoje), a
 * leitura continua exata, contando cada pessoa uma vez só.
 */
export async function getMyAnalyticsOverview(
  barId: string,
  from: Date,
  to: Date
): Promise<AnalyticsOverview> {
  const prev = previousPeriodRange(from, to)

  // ESC-07: eram 16 consultas — quatro contagens do período, quatro do
  // período anterior, duas de visitantes únicos, duas de interessados e
  // quatro quebras diárias — todas varrendo `bar_commercial_event`.
  //
  // Agora é uma só. A janela lida vai do início do período anterior até o
  // fim do atual, e `FILTER` separa os dois períodos e os quatro tipos numa
  // única passagem. A série diária volta como JSON na mesma resposta.
  const HIGH_INTENT = sql`('directions_opened', 'phone_clicked', 'whatsapp_opened')`
  const noPeriodoAtual = sql`occurred_at >= ${from} AND occurred_at <= ${to}`
  const noPeriodoAnterior = sql`occurred_at >= ${prev.start} AND occurred_at <= ${prev.end}`

  const result = await db.execute(sql`
    WITH eventos AS (
      SELECT type, actor_user_id, occurred_at, commercial_day
      FROM bar_commercial_event
      WHERE bar_id = ${barId}
        AND occurred_at >= ${prev.start}
        AND occurred_at <= ${to}
    ),
    diario AS (
      SELECT
        commercial_day::text AS date,
        COUNT(*) FILTER (WHERE type = 'profile_view')      AS profile_view,
        COUNT(*) FILTER (WHERE type = 'directions_opened') AS directions_opened,
        COUNT(*) FILTER (WHERE type = 'phone_clicked')     AS phone_clicked,
        COUNT(*) FILTER (WHERE type = 'whatsapp_opened')   AS whatsapp_opened,
        COUNT(*) FILTER (WHERE type IN ${HIGH_INTENT})     AS high_intent,
        COUNT(*) FILTER (WHERE type = 'classic_exposure')  AS classic_exposure,
        COUNT(*) FILTER (WHERE type = 'classic_click')      AS classic_click
      FROM eventos
      WHERE ${noPeriodoAtual}
      GROUP BY commercial_day
    )
    SELECT
      COUNT(*) FILTER (WHERE type = 'profile_view'      AND ${noPeriodoAtual})     AS profile_views,
      COUNT(*) FILTER (WHERE type = 'directions_opened' AND ${noPeriodoAtual})     AS directions_opened,
      COUNT(*) FILTER (WHERE type = 'phone_clicked'     AND ${noPeriodoAtual})     AS phone_clicked,
      COUNT(*) FILTER (WHERE type = 'whatsapp_opened'   AND ${noPeriodoAtual})     AS whatsapp_opened,
      COUNT(*) FILTER (WHERE type = 'classic_exposure' AND ${noPeriodoAtual})     AS classic_exposures,
      COUNT(*) FILTER (WHERE type = 'classic_click'    AND ${noPeriodoAtual})     AS classic_clicks,
      COUNT(*) FILTER (WHERE type = 'profile_view'      AND ${noPeriodoAnterior})  AS profile_views_prev,
      COUNT(*) FILTER (WHERE type = 'directions_opened' AND ${noPeriodoAnterior})  AS directions_opened_prev,
      COUNT(*) FILTER (WHERE type = 'phone_clicked'     AND ${noPeriodoAnterior})  AS phone_clicked_prev,
      COUNT(*) FILTER (WHERE type = 'whatsapp_opened'   AND ${noPeriodoAnterior})  AS whatsapp_opened_prev,
      COUNT(*) FILTER (WHERE type = 'classic_exposure' AND ${noPeriodoAnterior})  AS classic_exposures_prev,
      COUNT(*) FILTER (WHERE type = 'classic_click'    AND ${noPeriodoAnterior})  AS classic_clicks_prev,
      -- Contagens distintas sobre o período inteiro: quem visita em dois dias
      -- conta uma vez só. É por isso que elas não podem sair da soma dos
      -- rollups diários (ver comentário abaixo).
      COUNT(DISTINCT actor_user_id) FILTER (WHERE type = 'profile_view' AND ${noPeriodoAtual})    AS unique_visitors,
      COUNT(DISTINCT actor_user_id) FILTER (WHERE type = 'profile_view' AND ${noPeriodoAnterior}) AS unique_visitors_prev,
      COUNT(DISTINCT actor_user_id) FILTER (WHERE type IN ${HIGH_INTENT} AND ${noPeriodoAtual})    AS interested_people,
      COUNT(DISTINCT actor_user_id) FILTER (WHERE type IN ${HIGH_INTENT} AND ${noPeriodoAnterior}) AS interested_people_prev,
      (SELECT COALESCE(json_agg(d ORDER BY d.date), '[]'::json) FROM diario d) AS diario
    FROM eventos
  `)

  const row = result.rows[0] as Record<string, string | DailyRow[] | null>
  const n = (campo: string) => Number(row[campo] ?? 0)

  let profileViews = n('profile_views')
  let directionsOpened = n('directions_opened')
  let phoneClicked = n('phone_clicked')
  let whatsappOpened = n('whatsapp_opened')
  let classicExposures = n('classic_exposures')
  let classicClicks = n('classic_clicks')
  let profileViewsPrev = n('profile_views_prev')
  let directionsOpenedPrev = n('directions_opened_prev')
  let phoneClickedPrev = n('phone_clicked_prev')
  let whatsappOpenedPrev = n('whatsapp_opened_prev')
  let classicExposuresPrev = n('classic_exposures_prev')
  let classicClicksPrev = n('classic_clicks_prev')
  let uniqueVisitors = n('unique_visitors')
  let uniqueVisitorsPrev = n('unique_visitors_prev')
  let interestedPeople = n('interested_people')
  let interestedPeoplePrev = n('interested_people_prev')
  const limitations: AnalyticsLimitation[] = []

  const diario: DailyRow[] = (row.diario as DailyRow[] | null) ?? []

  // WEB-98: dias podados voltam pelos rollups finalizados — ver o comentário
  // do cabeçalho desta função para a precisão esperada nas contagens distintas.
  const diasPodados = await buscarDiasPodados(barId, prev, to)
  if (diasPodados.length > 0) {
    limitations.push('distinct_counts_are_daily_sums_after_retention')
    const atualIni = brasiliaDay(from)
    const atualFim = brasiliaDay(to)
    const anteriorIni = brasiliaDay(prev.start)
    const anteriorFim = brasiliaDay(prev.end)

    for (const dia of diasPodados) {
      const noAtual = dia.date >= atualIni && dia.date <= atualFim
      const noAnterior = dia.date >= anteriorIni && dia.date <= anteriorFim

      if (noAtual) {
        profileViews += dia.profile_views
        directionsOpened += dia.directions_opened
        phoneClicked += dia.phone_clicked
        whatsappOpened += dia.whatsapp_opened
        classicExposures += dia.classic_exposures
        classicClicks += dia.classic_clicks
        uniqueVisitors += dia.unique_visitors
        interestedPeople += dia.interested_people
      }
      if (noAnterior) {
        profileViewsPrev += dia.profile_views
        directionsOpenedPrev += dia.directions_opened
        phoneClickedPrev += dia.phone_clicked
        whatsappOpenedPrev += dia.whatsapp_opened
        classicExposuresPrev += dia.classic_exposures
        classicClicksPrev += dia.classic_clicks
        uniqueVisitorsPrev += dia.unique_visitors
        interestedPeoplePrev += dia.interested_people
      }

      diario.push({
        date: dia.date,
        profile_view: dia.profile_views,
        directions_opened: dia.directions_opened,
        phone_clicked: dia.phone_clicked,
        whatsapp_opened: dia.whatsapp_opened,
        high_intent:
          dia.directions_opened + dia.phone_clicked + dia.whatsapp_opened,
        classic_exposure: dia.classic_exposures,
        classic_click: dia.classic_clicks
      })
    }
  }

  const highIntentActions = directionsOpened + phoneClicked + whatsappOpened
  const highIntentActionsPrev =
    directionsOpenedPrev + phoneClickedPrev + whatsappOpenedPrev
  const dailyProfileViews = fillGaps(diario, 'profile_view', from, to)
  // WhatsApp, rota e telefone somados por dia, como o `highIntentActions` do
  // período: o plano sem os canais vê o total, nunca a divisão (WEB-449).
  const dailyHighIntentActions = fillGaps(diario, 'high_intent', from, to)

  return {
    uniqueVisitors,
    interestedPeople,
    highIntentActions,
    profileViews,
    directionsOpened,
    phoneClicked,
    whatsappOpened,
    classicExposures,
    classicClicks,
    uniqueVisitorsPrev,
    interestedPeoplePrev,
    highIntentActionsPrev,
    profileViewsPrev,
    directionsOpenedPrev,
    phoneClickedPrev,
    whatsappOpenedPrev,
    classicExposuresPrev,
    classicClicksPrev,
    uniqueVisitorsChange: pctChange(uniqueVisitors, uniqueVisitorsPrev),
    interestedPeopleChange: pctChange(interestedPeople, interestedPeoplePrev),
    highIntentActionsChange: pctChange(
      highIntentActions,
      highIntentActionsPrev
    ),
    profileViewsChange: pctChange(profileViews, profileViewsPrev),
    directionsOpenedChange: pctChange(directionsOpened, directionsOpenedPrev),
    phoneClickedChange: pctChange(phoneClicked, phoneClickedPrev),
    whatsappOpenedChange: pctChange(whatsappOpened, whatsappOpenedPrev),
    classicExposuresChange: pctChange(classicExposures, classicExposuresPrev),
    classicClicksChange: pctChange(classicClicks, classicClicksPrev),
    dailyProfileViews,
    dailyHighIntentActions,
    from: brasiliaDay(from),
    to: brasiliaDay(to),
    limitations
  }
}

/**
 * Get per-game snapshots for a bar within a date range.
 * Tenant-safe: both the game and its attributed events use the same bar_id.
 *
 * The effective game window is the stored interval or the same three-hour
 * fallback used by the public profile. Comparison normalizes counts per hour
 * of that window, so a two-hour game is not treated like a full-day game.
 *
 * Atribuição recente vem dos brutos. Dias finalizados sem nenhum bruto usam
 * a projeção por bar+jogo+dia, preservando a atribuição depois da poda. A
 * ausência total de brutos no dia é a fronteira de troca e evita dupla
 * contagem.
 */
async function getEventAnalyticsSnapshots(
  barId: string,
  from: Date,
  to: Date
): Promise<EventAnalyticsSnapshot[]> {
  const result = await db.execute(sql`
    WITH bruto AS (
      SELECT
        bce.source_event_id AS event_id,
        COUNT(DISTINCT bce.actor_user_id)
          FILTER (WHERE bce.type = 'profile_view') AS unique_visitors,
        COUNT(DISTINCT bce.actor_user_id)
          FILTER (
            WHERE bce.type IN ('directions_opened', 'phone_clicked', 'whatsapp_opened')
          ) AS interested_people,
        COUNT(*) FILTER (WHERE bce.type = 'profile_view') AS profile_views,
        COUNT(*) FILTER (WHERE bce.type = 'directions_opened') AS directions_opened,
        COUNT(*) FILTER (WHERE bce.type = 'phone_clicked') AS phone_clicked,
        COUNT(*) FILTER (WHERE bce.type = 'whatsapp_opened') AS whatsapp_opened
      FROM bar_commercial_event bce
      WHERE bce.bar_id = ${barId}
        AND bce.source_event_id IS NOT NULL
        AND bce.occurred_at >= ${from}
        AND bce.occurred_at <= ${to}
      GROUP BY bce.source_event_id
    ),
    podado AS (
      SELECT
        r.event_id,
        SUM(r.profile_views) AS profile_views,
        SUM(r.directions_opened) AS directions_opened,
        SUM(r.phone_clicked) AS phone_clicked,
        SUM(r.whatsapp_opened) AS whatsapp_opened
      FROM bar_commercial_event_daily_rollup r
      WHERE r.bar_id = ${barId}
        AND r.is_finalized = true
        AND r.commercial_day >= ${brasiliaDay(from)}::date
        AND r.commercial_day <= ${brasiliaDay(to)}::date
        AND NOT EXISTS (
          SELECT 1
          FROM bar_commercial_event bce
          WHERE bce.bar_id = r.bar_id
            AND bce.commercial_day = r.commercial_day
        )
      GROUP BY r.event_id
    )
    SELECT
      e.id AS event_id,
      ${gameTitle({
        id: sql`e.id`,
        participantFreeText: sql`e.participant_free_text`,
        championship: sql`e.championship`
      })} AS event_name,
      e.starts_at,
      GREATEST(
        EXTRACT(
          EPOCH FROM (
            ${eventEndSql('e')} - e.starts_at
          )
        ) / 3600,
        0.25
      ) AS window_hours,
      EXTRACT(ISODOW FROM ${brasiliaDaySql(sql`e.starts_at`)}) AS weekday,
      COALESCE(bruto.unique_visitors, 0) AS unique_visitors,
      COALESCE(bruto.interested_people, 0) AS interested_people,
      COALESCE(bruto.profile_views, 0) + COALESCE(podado.profile_views, 0) AS profile_views,
      COALESCE(bruto.directions_opened, 0) + COALESCE(podado.directions_opened, 0) AS directions_opened,
      COALESCE(bruto.phone_clicked, 0) + COALESCE(podado.phone_clicked, 0) AS phone_clicked,
      COALESCE(bruto.whatsapp_opened, 0) + COALESCE(podado.whatsapp_opened, 0) AS whatsapp_opened,
      -- WEB-323: dados do próprio bar, não analytics de torcedor. Saem das
      -- tabelas de reserva, então a poda dos eventos brutos não os alcança.
      (
        SELECT count(*)
        FROM reservation r
        WHERE r.event_id = e.id AND r.status = 'confirmed'
      ) AS reserved_people,
      (
        SELECT COALESCE(SUM(rc.used_count), 0)
        FROM reservation r
        JOIN reservation_code rc ON rc.reservation_id = r.id
        WHERE r.event_id = e.id AND r.status = 'confirmed'
      ) AS arrivals
    FROM event e
    LEFT JOIN bruto ON bruto.event_id = e.id
    LEFT JOIN podado ON podado.event_id = e.id
    WHERE e.bar_id = ${barId}
      AND e.published_at IS NOT NULL
      AND e.starts_at >= ${from}
      AND e.starts_at <= ${to}
    ORDER BY e.starts_at DESC
  `)

  const rows = result.rows as Array<{
    event_id: string
    event_name: string
    starts_at: string | Date
    window_hours: string | number
    weekday: string | number
    profile_views: string | number
    unique_visitors: string | number
    interested_people: string | number
    directions_opened: string | number
    phone_clicked: string | number
    whatsapp_opened: string | number
    reserved_people: string | number
    arrivals: string | number
  }>

  return rows.map((row) => ({
    eventId: row.event_id,
    eventName: row.event_name,
    startsAt: utcIso(row.starts_at),
    weekday: Number(row.weekday),
    windowHours: Number(row.window_hours),
    uniqueVisitors: Number(row.unique_visitors),
    interestedPeople: Number(row.interested_people),
    profileViews: Number(row.profile_views),
    directionsOpened: Number(row.directions_opened),
    phoneClicked: Number(row.phone_clicked),
    whatsappOpened: Number(row.whatsapp_opened),
    reservedPeople: Number(row.reserved_people),
    arrivals: Number(row.arrivals)
  }))
}

export interface EventAnalyticsQueryOptions {
  comparisonTarget?: EventComparisonTarget
  comparisonMode?: Exclude<AnalyticsComparisonMode, 'previous_period'>
  comparisonMetrics?: readonly ComparisonMetric[]
}

/**
 * GetMyEventAnalytics: per-event breakdown and optional plan-authorized
 * comparison for a bar within a date range.
 *
 * Quebra por evento não dá para reconstruir a partir dos rollups diários —
 * eles não têm dimensão de evento (WEB-98). Depois de podar os brutos de um
 * dia, os eventos daquele dia continuam listados, mas suas contagens por jogo
 * refletem apenas os brutos que sobreviveram.
 *
 * `uniqueVisitors` e `interestedPeople` são pessoas distintas e saem só dos
 * brutos: a projeção por jogo guarda contagens, não quem agiu. Jogo com dia
 * podado volta com zero nas duas (WEB-251).
 */
export async function getMyEventAnalytics(
  barId: string,
  from: Date,
  to: Date,
  options?: EventAnalyticsQueryOptions
): Promise<EventAnalyticsResponse> {
  const comparisonMode = options?.comparisonMode ?? 'cross_game'
  const [snapshots, historicalRows] = await Promise.all([
    getEventAnalyticsSnapshots(barId, from, to),
    options?.comparisonTarget && comparisonMode === 'advanced'
      ? getEventAnalyticsSnapshots(
          barId,
          new Date(from.getTime() - 84 * 24 * 60 * 60 * 1000),
          new Date(from.getTime() - 1)
        )
      : Promise.resolve<EventAnalyticsSnapshot[]>([])
  ])
  const events: EventAnalyticsRow[] = snapshots.map((row) => ({
    eventId: row.eventId,
    eventName: row.eventName,
    startsAt: row.startsAt,
    uniqueVisitors: row.uniqueVisitors,
    interestedPeople: row.interestedPeople,
    profileViews: row.profileViews,
    directionsOpened: row.directionsOpened,
    phoneClicked: row.phoneClicked,
    whatsappOpened: row.whatsappOpened,
    reservedPeople: row.reservedPeople,
    arrivals: row.arrivals
  }))

  const response: EventAnalyticsResponse = {
    events,
    from: brasiliaDay(from),
    to: brasiliaDay(to)
  }

  if (options?.comparisonTarget) {
    response.comparison = buildEventComparison({
      mode: comparisonMode,
      target: options.comparisonTarget,
      currentRows: snapshots,
      historicalRows,
      metrics: options.comparisonMetrics
    })
  }

  return response
}

/**
 * O que o plano rendeu no mês de Brasília que contém `now` (Plano e cobrança,
 * 3o e 3q; WEB-446):
 * - `going`: presenças marcadas ("Vou assistir aqui") nos jogos do bar do mês,
 *   pela data do jogo;
 * - `validatedCodes`: códigos validados no balcão e não desfeitos. O lançado
 *   depois pela comanda (`late`, WEB-412) conta na data do jogo, como a visita;
 * - `classicsOnTop`: clássicos em que o bar apareceu no topo da busca (jogos
 *   distintos com `classic_exposure` no mês).
 *
 * Os brutos de analytics ficam 395 dias, então o mês corrente nunca depende
 * dos rollups.
 */
export async function getMonthNumbers(barId: string, now = new Date()) {
  const { monthStart, nextMonth } = brasiliaWindows(now)
  return getBarNumbers(barId, monthStart, nextMonth)
}

/**
 * Os números de `getMonthNumbers` num período qualquer, `[start, end)`, mais
 * as aberturas do perfil (`profileViews`, a "Aberturas" do Desempenho). O
 * resumo da semana por e-mail (WEB-441) lê a semana passada por aqui.
 */
export async function getBarNumbers(
  barId: string,
  start: Date,
  end: Date
): Promise<{
  going: number
  validatedCodes: number
  classicsOnTop: number
  profileViews: number
}> {
  const from = sql`${start.toISOString()}::timestamptz`
  const to = sql`${end.toISOString()}::timestamptz`
  // `starts_at` é `timestamp` guardando UTC: vira instante antes de comparar.
  const startsAt = sql`(e.starts_at AT TIME ZONE 'UTC')`

  const result = await db.execute(sql`
    SELECT
      (
        SELECT COUNT(*)
        FROM attendance a
        JOIN event e ON e.id = a.event_id
        WHERE e.bar_id = ${barId}
          AND e.published_at IS NOT NULL
          AND ${startsAt} >= ${from} AND ${startsAt} < ${to}
      ) AS going,
      (
        SELECT COUNT(*)
        FROM reservation_code_use u
        JOIN reservation_code rc ON rc.id = u.code_id
        JOIN reservation r ON r.id = rc.reservation_id
        JOIN event e ON e.id = r.event_id
        WHERE e.bar_id = ${barId}
          AND u.undone_at IS NULL
          AND CASE WHEN u.late THEN ${startsAt} ELSE u.used_at END >= ${from}
          AND CASE WHEN u.late THEN ${startsAt} ELSE u.used_at END < ${to}
      ) AS validated_codes,
      (
        SELECT COUNT(DISTINCT source_event_id)
        FROM bar_commercial_event
        WHERE bar_id = ${barId}
          AND type = 'classic_exposure'
          AND occurred_at >= ${from} AND occurred_at < ${to}
      ) AS classics_on_top,
      (
        SELECT COUNT(*)
        FROM bar_commercial_event
        WHERE bar_id = ${barId}
          AND type = 'profile_view'
          AND occurred_at >= ${from} AND occurred_at < ${to}
      ) AS profile_views
  `)
  const row = result.rows[0] as Record<string, string | number>
  return {
    going: Number(row.going),
    validatedCodes: Number(row.validated_codes),
    classicsOnTop: Number(row.classics_on_top),
    profileViews: Number(row.profile_views)
  }
}
