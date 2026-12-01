import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  comparisonStartsOn,
  performanceStage,
  sinceLive,
  untilGame
} from '@findsports_oficial/db/performance-history'
import { useIsFetching, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type KeyboardEvent, type PointerEvent, useState } from 'react'
import {
  type AdminEvent,
  type AnalyticsOverviewData,
  type EventAnalyticsState,
  getInterestRate,
  getMainAction
} from '@/components/admin/admin-model'
import {
  useMyAnalyticsEntitlements,
  useMyBar,
  useMyEventCreationPolicy,
  useMyEvents,
  useMySubscription
} from '@/components/admin/admin-queries'
import {
  type AnalyticsPeriodPreset,
  getAnalyticsRange,
  getAvailableAnalyticsPeriods,
  getPeriodDays,
  toCommercialDate
} from '@/components/admin/analytics-period'
import { MetricHint } from '@/components/admin/metric-hint'
import { useMinuteNow } from '@/components/app/minute-tick'
import { Add, Arrow, Sparkle } from '@/components/landing/v3/icons'
import { getShownPlan } from '@/lib/lapsed-plan'
import { getPlan } from '@/lib/plan-catalog'
import { getUserFacingMessage, isRetryableError } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { ComoCadaJogo } from './como-cada-jogo'
import { curveY, fitTop, smooth } from './curva'
import {
  isDraft,
  useEventAnalytics,
  useEventNumbers,
  useHashScroll
} from './dados'
import { brasiliaTime, dayLabel, eventTitle } from './noite'
import { NovoJogo } from './novo-jogo'
import { usePainel } from './painel-shell'
import { diaDaSugestao, SugestoesDeJogo } from './sugestoes-de-jogo'

/*
 * Desempenho (WEB-501, fase 3; protótipo `desempenho`, `bigChart`,
 * `wireChart`): o período, os três números, a atividade diária, quem foi
 * pela Onside, os canais, cada jogo (com "Comparar jogos") e a entrega nos
 * clássicos. O que o plano não vê vem nulo do servidor e vira uma frase.
 */

const fmt = (n: number) => n.toLocaleString('pt-BR')

/** "+13%", "−4 p.p.", ou `null` sem base. */
export function changeText(
  value: number | null | undefined,
  unit: '%' | 'p.p.' = '%'
): string | null {
  if (value === null || value === undefined || !Number.isFinite(value))
    return null
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  const abs = Math.abs(value).toLocaleString('pt-BR', {
    maximumFractionDigits: 1
  })
  return `${sign}${abs}${unit === '%' ? '%' : ' p.p.'}`
}

/** Alta em acid; queda e empate neutros. */
const deltaClass = (text: string) =>
  text.startsWith('+') ? undefined : 'is-down'

function Delta({
  value,
  unit,
  vs
}: {
  value: number | null | undefined
  unit?: '%' | 'p.p.'
  vs: string | null
}) {
  const text = vs ? changeText(value, unit) : null
  if (!text) return null
  return (
    <span className="pn-delta">
      <em className={deltaClass(text)}>{text}</em>
      <span>{vs}</span>
    </span>
  )
}

export const rateText = (rate: number | null) =>
  rate === null
    ? '—'
    : `${(rate * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`

/** "7 out — 5 nov 2026". */
function periodLabel(from: string, to: string): string {
  const part = (date: string, year: boolean) =>
    new Date(`${date}T12:00:00.000Z`)
      .toLocaleDateString('pt-BR', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
        ...(year ? { year: 'numeric' } : {})
      })
      .replace(/\./g, '')
      .replace(/ de /g, ' ')
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return from === to
    ? part(to, true)
    : `${part(from, !sameYear)} — ${part(to, true)}`
}

function versus(from: string, to: string): string {
  const days = getPeriodDays(from, to)
  return days === 1 ? 'vs o dia antes' : `vs ${days} dias antes`
}

function ErroBloco({
  error,
  fallback,
  retry
}: {
  error: unknown
  fallback: string
  retry: () => void
}) {
  return (
    <div className="pn-aviso is-error" role="alert">
      <div className="pn-aviso-t">
        <b>{getUserFacingMessage(error, fallback)}</b>
      </div>
      {isRetryableError(error) ? (
        <button type="button" className="pn-btn pn-ghost pn-sm" onClick={retry}>
          Tentar novamente
        </button>
      ) : null}
    </div>
  )
}

export function DesempenhoPage() {
  const trpc = useTRPC()
  const {
    analyticsRange: range,
    setAnalyticsRange,
    analyticsPreset: preset,
    setAnalyticsPreset
  } = usePainel()
  const { data: bar } = useMyBar()
  const events = useMyEvents()
  const sub = useMySubscription()
  const entitlements = useMyAnalyticsEntitlements()
  const overview = useQuery({
    ...trpc.commercialAnalytics.getMyAnalyticsOverview.queryOptions(range),
    meta: { errorToast: false }
  })
  const analytics = useEventAnalytics(
    range,
    (events.data ?? []).filter((e) => !isDraft(e))
  )
  const fetchingEvents =
    useIsFetching(trpc.commercialAnalytics.getMyEventAnalytics.pathFilter()) > 0
  useHashScroll(overview.isSuccess && analytics.state.status !== 'loading')

  const [custom, setCustom] = useState(range)
  const [customError, setCustomError] = useState<string | null>(null)

  const periods = entitlements.data
    ? getAvailableAnalyticsPeriods(entitlements.data.maxDaysRetention)
    : []
  // O servidor recusa início antes dos últimos N dias do plano.
  const maxDays = entitlements.data?.maxDaysRetention ?? null
  const earliest =
    maxDays === null ? undefined : brasiliaDay(new Date(), -(maxDays - 1))
  const choose = (next: AnalyticsPeriodPreset) => {
    setCustomError(null)
    if (next === 'custom') return setAnalyticsPreset(next)
    if (!periods.some((option) => option.id === next)) return
    setAnalyticsRange(
      getAnalyticsRange(
        next,
        new Date(),
        bar ? new Date(bar.createdAt) : undefined
      )
    )
    setAnalyticsPreset(next)
  }
  const applyCustom = () => {
    if (!custom.from || !custom.to)
      return setCustomError('Informe as duas datas do período.')
    if (custom.from > custom.to)
      return setCustomError(
        'A data inicial deve ser anterior ou igual à data final.'
      )
    if (earliest && custom.from < earliest)
      return setCustomError(`Seu plano mostra só os últimos ${maxDays} dias.`)
    setAnalyticsRange(custom)
    setAnalyticsPreset('custom')
  }

  const d = overview.data
  const subscription = sub.data
  const planKnown = sub.isFetched && !sub.isLoading && !sub.isError
  const shown = planKnown ? getShownPlan(subscription) : null
  const planLabel = d
    ? [
        planKnown && !subscription
          ? 'Sem plano'
          : `Plano ${getPlan(d.plan).name}`,
        shown?.note
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const now = useMinuteNow()
  const policy = useMyEventCreationPolicy()
  const [creating, setCreating] = useState(false)
  // Bar com pouca história (WEB-467): bloco sem dado some, e a comparação
  // só vale quando o período anterior inteiro é de depois da criação.
  const stage = events.data ? performanceStage(events.data, now) : null
  const early = stage !== null && stage.kind !== 'played'
  const compareOn =
    d && bar && preset !== 'all' && d.to === toCommercialDate(new Date(now))
      ? comparisonStartsOn(bar.createdAt, getPeriodDays(d.from, d.to), now)
      : null
  // "Tudo" não tem período anterior (WEB-263).
  const vs = d && preset !== 'all' && !compareOn ? versus(d.from, d.to) : null
  const hasNumbers =
    !!d &&
    (d.uniqueVisitors > 0 || d.profileViews > 0 || d.interestedPeople > 0)

  return (
    <>
      <header className="pn-head">
        <div>
          <p className="pn-k">
            {periodLabel(range.from, range.to)}
            {planLabel ? ` · ${planLabel}` : null}
          </p>
          <h1 className="pn-disp">Desempenho</h1>
        </div>
        <section
          className="pn-per"
          aria-label="Período das analytics"
          aria-busy={entitlements.isLoading || overview.isFetching}
        >
          {entitlements.isError ? (
            <ErroBloco
              error={entitlements.error}
              fallback="Não foi possível carregar os períodos disponíveis."
              retry={() => void entitlements.refetch()}
            />
          ) : (
            <fieldset className="pn-tabs" aria-label="Período">
              {periods.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={preset === option.id}
                  onClick={() => choose(option.id)}
                >
                  {option.label}
                </button>
              ))}
              {entitlements.data ? (
                <button
                  type="button"
                  aria-pressed={preset === 'custom'}
                  onClick={() => choose('custom')}
                >
                  Personalizado
                </button>
              ) : null}
            </fieldset>
          )}
          <p className="pn-hint">
            {entitlements.data
              ? entitlements.data.maxDaysRetention === null
                ? 'Seu plano permite todo o histórico disponível.'
                : `Seu plano permite até ${entitlements.data.maxDaysRetention} dias.`
              : entitlements.isLoading
                ? 'Carregando os períodos…'
                : null}
            {overview.isFetching || fetchingEvents ? (
              <span role="status"> Atualizando…</span>
            ) : null}
          </p>
        </section>
      </header>

      {preset === 'custom' ? (
        <form
          method="post"
          className="pn-card pn-custom"
          onSubmit={(event) => {
            event.preventDefault()
            applyCustom()
          }}
        >
          <label className="pn-fl">
            <span className="pn-fl-l">De</span>
            <input
              type="date"
              className="pn-inp"
              aria-label="Data inicial"
              min={earliest}
              value={custom.from}
              onChange={(event) => {
                setCustom({ ...custom, from: event.target.value })
                setCustomError(null)
              }}
            />
          </label>
          <label className="pn-fl">
            <span className="pn-fl-l">Até</span>
            <input
              type="date"
              className="pn-inp"
              aria-label="Data final"
              min={earliest}
              value={custom.to}
              onChange={(event) => {
                setCustom({ ...custom, to: event.target.value })
                setCustomError(null)
              }}
            />
          </label>
          <button type="submit" className="pn-btn pn-ink pn-sm">
            Consultar período
          </button>
          {customError ? (
            <p className="pn-ferr" role="alert">
              {customError}
            </p>
          ) : null}
        </form>
      ) : null}

      {stage?.kind === 'no-games' ? (
        <SemJogo
          canCreate={policy.data?.canCreate === true}
          onNew={() => setCreating(true)}
        />
      ) : stage?.kind === 'before-first' ? (
        <AntesDoJogo game={stage.game} now={now} />
      ) : null}

      {compareOn && d && (!early || hasNumbers) ? (
        <p className="pn-note pn-cmp-note" role="note">
          A comparação com os {getPeriodDays(d.from, d.to)} dias anteriores
          aparece em {dayLabel(compareOn).replace(/^\S+, /, '')}.
        </p>
      ) : null}

      {overview.isLoading || events.isLoading ? (
        <div className="pn-skel pn-big3-skel" role="status" aria-busy="true">
          <span className="sr-only">Carregando desempenho do bar…</span>
          <i />
          <i />
          <i />
        </div>
      ) : overview.isError || !d ? (
        <div className="pn-avisos">
          <ErroBloco
            error={overview.error}
            fallback="Não foi possível carregar as métricas. Tente novamente."
            retry={() => void overview.refetch()}
          />
        </div>
      ) : early && !hasNumbers ? null : (
        <Numeros
          data={d}
          vs={vs}
          games={analytics.state}
          since={bar?.createdAt}
          early={early}
        />
      )}

      {early ? null : (
        <section
          id="como-cada-jogo"
          className="pn-card pn-sec"
          aria-labelledby="pn-ccj-t"
        >
          <ComoCadaJogo state={analytics.state} titleId="pn-ccj-t" />
        </section>
      )}

      {d &&
      (!early ||
        d.classicExposures === null ||
        d.classicClicks === null ||
        d.classicExposures > 0) ? (
        <Classicos data={d} vs={vs} />
      ) : null}

      <Compartilhamentos />

      {creating ? (
        <NovoJogo mode={{ kind: 'new' }} onClose={() => setCreating(false)} />
      ) : null}
    </>
  )
}

function Numeros({
  data: d,
  vs,
  games,
  since,
  early
}: {
  data: AnalyticsOverviewData
  vs: string | null
  games: EventAnalyticsState
  /** A criação do bar: o gráfico começa nela. */
  since?: string | Date
  /** Antes do primeiro jogo encerrado: bloco sem dado some. */
  early: boolean
}) {
  const rate = getInterestRate(d.interestedPeople, d.uniqueVisitors)
  const prevRate =
    d.interestedPeoplePrev !== null && d.uniqueVisitorsPrev
      ? getInterestRate(d.interestedPeoplePrev, d.uniqueVisitorsPrev)
      : null
  const views = changeText(d.profileViewsChange)
  const rows = games.status === 'ready' ? games.items : []
  const showsQuemFoi =
    !early ||
    rows.some((row) => (row.reservedPeople ?? 0) + (row.arrivals ?? 0) > 0)
  const showsCanais =
    !early ||
    [d.whatsappOpened, d.directionsOpened, d.phoneClicked].some(
      (count) => (count ?? 0) > 0
    )

  return (
    <>
      {d.limitations.includes(
        'distinct_counts_are_daily_sums_after_retention'
      ) ? (
        <p className="pn-aviso is-warn pn-limit-note" role="note">
          Visitantes e interessados de dias já consolidados são somados por dia.
          A mesma pessoa em dias diferentes pode aparecer mais de uma vez nessa
          janela.
        </p>
      ) : null}

      <section
        className="pn-big3"
        aria-label="Resumo do período"
        data-passeio="numeros"
      >
        <div>
          <span className="pn-l">
            Pessoas que viram seu bar
            <MetricHint metric="reach" />
          </span>
          <b>{fmt(d.uniqueVisitors)}</b>
          <p>
            abriram {fmt(d.profileViews)}{' '}
            {d.profileViews === 1 ? 'vez' : 'vezes'} a página do bar
            {vs && views ? ` · ${views} nas aberturas` : null}
          </p>
          <Delta value={d.uniqueVisitorsChange} vs={vs} />
        </div>
        <div>
          <span className="pn-l">
            Se interessaram
            <MetricHint metric="interest" />
          </span>
          <b>{fmt(d.interestedPeople)}</b>
          <p>tocaram em WhatsApp, rota ou telefone</p>
          <Delta value={d.interestedPeopleChange} vs={vs} />
        </div>
        <div>
          <span className="pn-l">
            Taxa de interesse
            <MetricHint metric="interestRate" />
          </span>
          <b>{rateText(rate)}</b>
          <p>de quem viu o bar, quantos quiseram ir</p>
          <Delta
            value={
              rate !== null && prevRate !== null
                ? Math.round((rate - prevRate) * 1000) / 10
                : null
            }
            unit="p.p."
            vs={vs}
          />
        </div>
      </section>

      <Atividade data={d} vs={vs} since={since} />

      {early && !showsQuemFoi && !showsCanais ? null : (
        <div className="pn-duo">
          {showsQuemFoi ? <QuemFoi state={games} /> : null}
          {showsCanais ? <Canais data={d} vs={vs} /> : null}
        </div>
      )}
    </>
  )
}

/* ─── Atividade diária ─── */

type Dia = { date: string; views: number; actions: number }

/**
 * As aberturas por dia e, no mesmo dia, WhatsApp, rota e telefone somados
 * (`dailyHighIntentActions`, de todos os planos; WEB-449).
 */
export function dailySeries(d: {
  dailyProfileViews: { date: string; value: number }[]
  dailyHighIntentActions: { date: string; value: number }[]
}): Dia[] {
  const actions = new Map(
    d.dailyHighIntentActions.map((point) => [point.date, point.value])
  )
  return d.dailyProfileViews.map(({ date, value }) => ({
    date,
    views: value,
    actions: actions.get(date) ?? 0
  }))
}

/** "11/10". */
const shortDay = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`

/** "dom, 1 nov". */
const longDay = dayLabel

/** Teto redondo da escala, para a régua de cima sair num número limpo. */
function niceTop(max: number): number {
  if (max <= 4) return 4
  const power = 10 ** Math.floor(Math.log10(max))
  return (
    [1, 2, 2.5, 4, 5, 6, 8, 10].map((m) => m * power).find((v) => v >= max) ??
    10 * power
  )
}

const W = 900
const H = 260
const BASE = 24
const TOP = 16

function Atividade({
  data: d,
  vs,
  since
}: {
  data: AnalyticsOverviewData
  vs: string | null
  since?: string | Date
}) {
  const [show, setShow] = useState({ views: true, actions: true })
  // Onde o cursor está, em dias (fracionário: o ponto anda por cima da curva
  // e encosta no topo, que pode cair entre dois dias). O dia é o mais perto.
  const [hover, setHover] = useState<number | null>(null)
  const all = dailySeries(d)
  const live = since ? sinceLive(all, since) : all
  const days = live.length ? live : all

  const count = days.length
  const totalViews = days.reduce((sum, day) => sum + day.views, 0)
  const totalActions = days.reduce((sum, day) => sum + day.actions, 0)
  const top = niceTop(
    Math.max(...days.flatMap((day) => [day.views, day.actions]))
  )
  const x = (i: number) => (count === 1 ? W / 2 : (i / (count - 1)) * W)
  const floor = H - BASE
  const scale = (v: number, t: number) => floor - (v / top) * (floor - t)
  const series = (t: number) =>
    [days.map((d) => d.views), days.map((d) => d.actions)].map((vs) =>
      vs.map((v, i): [number, number] => [x(i), scale(v, t)])
    )
  // O arredondado entre dois dias iguais no alto sobe acima deles: a escala
  // desce até ele caber no SVG, sem cortar nem achatar o pico. A folga de 8
  // cabe o raio do ponto do cursor (6px) até na altura de 200px do celular.
  const plotTop = fitTop(series(TOP), floor, TOP, 8)
  const [viewsPts = [], actionsPts = []] = series(plotTop)
  const views = smooth(viewsPts, floor)
  const actions = smooth(actionsPts, floor)
  const at = hover ?? (count === 1 ? 0 : null)
  const active = at === null ? null : Math.round(at)
  const day = active === null ? undefined : days[active]
  const clamp = (i: number) => Math.min(count - 1, Math.max(0, i))
  const cx = at === null ? 0 : count === 1 ? W / 2 : (at / (count - 1)) * W
  const dotTop = (pts: [number, number][]) =>
    `${((count === 1 ? (pts[0]?.[1] ?? floor) : curveY(pts, floor, cx)) / H) * 100}%`
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const f = (event.clientX - box.left) / box.width
    setHover(clamp(f * (count - 1)))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') return setHover(null)
    const step =
      event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!step) return
    event.preventDefault()
    setHover((current) =>
      clamp(Math.round(current ?? (step > 0 ? -1 : count)) + step)
    )
  }
  const ticks = [
    ...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (count - 1))))
  ]
  const viewsChange = vs ? changeText(d.profileViewsChange) : null
  const actionsChange = vs ? changeText(d.highIntentActionsChange) : null

  return (
    <section className="pn-card pn-sec" aria-labelledby="pn-atv-t">
      <div className="pn-chd">
        <h3 id="pn-atv-t">Atividade diária</h3>
        <small>passe o mouse ou toque para ver o dia</small>
      </div>
      <div className="pn-legend">
        <button
          type="button"
          aria-pressed={show.views}
          onClick={() => setShow({ ...show, views: !show.views })}
        >
          <i />
          <span>
            <b>{fmt(totalViews)}</b>
            <small>aberturas{viewsChange ? ` · ${viewsChange}` : ''}</small>
          </span>
        </button>
        <button
          type="button"
          aria-pressed={show.actions}
          onClick={() => setShow({ ...show, actions: !show.actions })}
        >
          <i className="is-d" />
          <span>
            <b>{fmt(totalActions)}</b>
            <small>
              WhatsApp, rota e telefone
              {actionsChange ? ` · ${actionsChange}` : ''}
            </small>
          </span>
        </button>
      </div>
      {/* Controle deslizante de dia: as setas andam e o leitor de tela lê o
          dia em `aria-valuetext`. */}
      <div
        className="pn-chartbox"
        role="slider"
        tabIndex={0}
        aria-label={`Atividade diária, de ${shortDay(days[0]?.date ?? '')} a ${shortDay(days[count - 1]?.date ?? '')}`}
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={active ?? count - 1}
        aria-valuetext={
          day
            ? `${longDay(day.date)}: ${day.views} aberturas, ${day.actions} em WhatsApp, rota e telefone`
            : undefined
        }
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setHover(null)
        }}
        onBlur={() => setHover(null)}
        onKeyDown={onKeyDown}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="pn-gB" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#c9f135" stopOpacity=".75" />
              <stop offset="1" stopColor="#c9f135" stopOpacity=".04" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <line
              key={f}
              x1="0"
              x2={W}
              y1={floor - f * (floor - plotTop)}
              y2={floor - f * (floor - plotTop)}
              stroke="var(--line)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {show.views && count > 1 ? (
            <>
              <path
                d={`${views} L${W} ${H - BASE} L0 ${H - BASE} Z`}
                fill="url(#pn-gB)"
              />
              <path
                d={views}
                fill="none"
                stroke="var(--chart-line)"
                strokeWidth="2.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          ) : null}
          {show.actions && count > 1 ? (
            <path
              d={actions}
              fill="none"
              stroke="var(--fg)"
              strokeWidth="2"
              strokeDasharray="6 5"
              strokeLinecap="round"
              opacity=".7"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {at !== null ? (
            <line
              x1={cx}
              x2={cx}
              y1={10}
              y2={H - BASE}
              stroke="var(--fg)"
              strokeWidth="1"
              opacity=".5"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        <span
          className="pn-ytop"
          style={{ top: `calc(${(plotTop / H) * 100}% - 16px)` }}
          aria-hidden="true"
        >
          {fmt(top)}
        </span>
        {day && active !== null ? (
          <>
            {show.views ? (
              <span
                className="pn-dot"
                style={{ left: `${(cx / W) * 100}%`, top: dotTop(viewsPts) }}
                aria-hidden="true"
              />
            ) : null}
            {show.actions ? (
              <span
                className="pn-dot is-d"
                style={{
                  left: `${(cx / W) * 100}%`,
                  top: dotTop(actionsPts)
                }}
                aria-hidden="true"
              />
            ) : null}
            {/* Ao lado da linha do cursor, do lado com mais espaço: em cima
                dela cobria o ponto do pico. */}
            <div
              className={`pn-tip${cx > W / 2 ? ' is-l' : ''}`}
              style={{ left: `${(cx / W) * 100}%` }}
              aria-hidden="true"
            >
              {longDay(day.date)}
              <br />
              {day.views} {day.views === 1 ? 'abertura' : 'aberturas'}
              <br />
              {day.actions} {day.actions === 1 ? 'contato' : 'contatos'}
            </div>
          </>
        ) : null}
      </div>
      <div className="pn-axis" aria-hidden="true">
        {ticks.map((i, n) => (
          <span key={i} className={n % 2 ? 'pn-axis-odd' : undefined}>
            {shortDay(days[i]?.date ?? '')}
          </span>
        ))}
      </div>
    </section>
  )
}

/* ─── Quem foi pela Onside ─── */

function QuemFoi({ state }: { state: EventAnalyticsState }) {
  const { elite } = usePainel()
  const rows = state.status === 'ready' ? state.items : []
  const known = rows.some((row) => row.reservedPeople !== null)
  const marked = rows.reduce((sum, row) => sum + (row.reservedPeople ?? 0), 0)
  const arrived = rows.reduce((sum, row) => sum + (row.arrivals ?? 0), 0)
  const share = marked ? Math.round((arrived / marked) * 100) : null

  return (
    <section
      className="pn-card"
      aria-labelledby="pn-qfo-t"
      data-passeio="quemfoi"
    >
      <div className="pn-chd">
        <h3 id="pn-qfo-t">Quem foi pela Onside</h3>
        {share !== null ? <small>{share}% chegaram ao bar</small> : null}
      </div>
      {state.status === 'loading' ? (
        <p className="pn-note">Carregando…</p>
      ) : known || (elite && state.status === 'empty') ? (
        <>
          <div className="pn-funnel">
            <div>
              <b>{fmt(marked)}</b>
              <span>marcaram que iam</span>
            </div>
            <span className="pn-arrow" aria-hidden="true">
              <Arrow size={22} />
            </span>
            <div>
              <b>{fmt(arrived)}</b>
              <span>validaram no balcão</span>
            </div>
          </div>
          <div className="pn-prog" aria-hidden="true">
            <i style={{ width: `${share ?? 0}%` }} />
          </div>
          <p className="pn-note">
            Quem marcou “Vou assistir aqui” e quem mostrou o código, nos jogos
            do período. Não entram na taxa de interesse.
          </p>
        </>
      ) : state.status === 'error' ? (
        <p className="pn-note">
          Não foi possível carregar os jogos do período.
        </p>
      ) : (
        <>
          <p className="pn-note">
            Quem marcou “Vou assistir aqui” e quem validou o código no balcão é
            do plano Elite: o código e a oferta da casa saem só nele.
          </p>
          <Link to="/plan" search={{ origin: 'admin' }} className="pn-go">
            Ver planos <Arrow size={16} />
          </Link>
        </>
      )}
    </section>
  )
}

/* ─── Como te procuraram ─── */

function Canais({
  data: d,
  vs
}: {
  data: AnalyticsOverviewData
  vs: string | null
}) {
  const items = [
    {
      label: 'WhatsApp',
      count: d.whatsappOpened,
      change: d.whatsappOpenedChange
    },
    {
      label: 'Rota',
      count: d.directionsOpened,
      change: d.directionsOpenedChange
    },
    { label: 'Telefone', count: d.phoneClicked, change: d.phoneClickedChange }
  ]
  const locked = items.some((item) => item.count === null)
  const total = items.reduce((sum, item) => sum + (item.count ?? 0), 0)
  const main = locked ? '—' : getMainAction(d)
  const topShare = Math.max(
    ...items.map((item) => (total ? (item.count ?? 0) / total : 0))
  )

  return (
    <section
      className="pn-card"
      aria-labelledby="pn-ctp-t"
      data-passeio="canais"
    >
      <div className="pn-chd">
        <h3 id="pn-ctp-t">
          Como te procuraram
          <MetricHint metric="channels" />
        </h3>
        {main !== '—' ? <small>mais usado: {main}</small> : null}
      </div>
      {locked ? (
        <>
          <p className="pn-note">
            WhatsApp, rota e telefone, canal a canal, são do Pro e do Elite. No
            seu plano o painel conta as aberturas da página.
          </p>
          <Link to="/plan" search={{ origin: 'admin' }} className="pn-go">
            Ver planos <Arrow size={16} />
          </Link>
        </>
      ) : total === 0 ? (
        <p className="pn-note">
          Ninguém tocou em WhatsApp, rota ou telefone no período.
        </p>
      ) : (
        <div className="pn-hbars">
          {items.map((item) => {
            const share = (item.count ?? 0) / total
            const change = vs ? changeText(item.change) : null
            return (
              <div
                key={item.label}
                className={`pn-hb${item.label === main ? ' is-top' : ''}`}
              >
                <div className="pn-hb-t">
                  <span>
                    {item.label}
                    {change ? (
                      <em className={deltaClass(change)}>{change}</em>
                    ) : null}
                  </span>
                  <span>
                    <b>{fmt(item.count ?? 0)}</b>{' '}
                    <span className="pn-hb-p">{Math.round(share * 100)}%</span>
                  </span>
                </div>
                <div className="pn-hb-tr" aria-hidden="true">
                  <i
                    style={{
                      width: `${topShare ? (share / topShare) * 100 : 0}%`
                    }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

/* ─── Entrega nos clássicos ─── */

function Classicos({
  data: d,
  vs
}: {
  data: AnalyticsOverviewData
  vs: string | null
}) {
  const locked = d.classicExposures === null || d.classicClicks === null
  const ctr =
    !locked && d.classicExposures
      ? rateText((d.classicClicks ?? 0) / d.classicExposures)
      : '—'
  // Sem clássico no período, "0%" de variação não diz nada.
  const happened = !!d.classicExposures
  const exp = vs && happened ? changeText(d.classicExposuresChange) : null
  const clicks = vs && happened ? changeText(d.classicClicksChange) : null

  return (
    <section className="pn-card pn-sec" aria-labelledby="pn-eec-t">
      <div className="pn-chd">
        <h3 id="pn-eec-t">
          Entrega nos clássicos <span className="pn-elite">ELITE</span>
        </h3>
        {!locked && vs && happened ? <small>{vs}</small> : null}
      </div>
      {locked ? (
        <>
          <p className="pn-note">
            Em clássico, o Elite aparece primeiro para quem procura o jogo perto
            do bar. Aqui fica quantas vezes o bar ficou no topo e quantos
            abriram a página a partir dali.
          </p>
          <Link to="/plan" search={{ origin: 'admin' }} className="pn-go">
            Ver planos <Arrow size={16} />
          </Link>
        </>
      ) : (
        <>
          <div className="pn-nums">
            <div>
              <b>{fmt(d.classicExposures ?? 0)}</b>
              <span>vezes no topo em jogo grande</span>
              {exp ? <em className={deltaClass(exp)}>{exp}</em> : null}
            </div>
            <div>
              <b>{fmt(d.classicClicks ?? 0)}</b>
              <span>abriram o bar a partir do topo</span>
              {clicks ? <em className={deltaClass(clicks)}>{clicks}</em> : null}
            </div>
            <div>
              <b>{ctr}</b>
              <span>taxa de clique</span>
            </div>
          </div>
          <p className="pn-note">
            Em clássico, o Elite aparece primeiro para quem procura o jogo perto
            do bar.
            {d.classicExposures === 0
              ? ' Ainda não houve clássico no período.'
              : null}
          </p>
        </>
      )}
    </section>
  )
}

/**
 * Os cartões de compartilhar dos jogos do bar nos últimos 30 dias: quantos o
 * bar mandou, quantos torcedores mandaram e quantas vezes os links foram
 * abertos (robô de prévia não conta). Some sem nenhum link.
 */
function Compartilhamentos() {
  const trpc = useTRPC()
  const stats = useQuery({
    ...trpc.share.barStats.queryOptions(),
    meta: { errorToast: false }
  })
  const d = stats.data
  if (!d || d.bar + d.fans === 0) return null
  return (
    <section className="pn-card pn-sec" aria-labelledby="pn-shr-t">
      <div className="pn-chd">
        <h3 id="pn-shr-t">Jogos compartilhados</h3>
        <small>últimos 30 dias</small>
      </div>
      <div className="pn-nums">
        <div>
          <b>{fmt(d.bar)}</b>
          <span>{d.bar === 1 ? 'link seu' : 'links seus'}</span>
        </div>
        <div>
          <b>{fmt(d.fans)}</b>
          <span>
            {d.fans === 1 ? 'link de torcedor' : 'links de torcedores'}
          </span>
        </div>
        <div>
          <b>{fmt(d.opens)}</b>
          <span>{d.opens === 1 ? 'abertura' : 'aberturas'} dos links</span>
        </div>
      </div>
      <p className="pn-note">
        Conta quem abriu o link do cartão, de qualquer jogo seu. A prévia do
        WhatsApp não conta como abertura.
      </p>
    </section>
  )
}

/* ─── Bar sem jogo e antes do primeiro jogo (WEB-467) ─── */

function SemJogo({
  canCreate,
  onNew
}: {
  canCreate: boolean
  onNew: () => void
}) {
  const { elite } = usePainel()
  return (
    <>
      <section
        className="pn-now is-empty"
        aria-label="Ainda sem número"
        data-passeio="numeros"
      >
        <div className="pn-now-l">
          <span className="pn-tag">AINDA SEM NÚMERO</span>
          <h2 className="pn-disp">
            Os números chegam <span>com o primeiro jogo</span>
          </h2>
          <p className="pn-now-p">
            {elite
              ? 'Quem viu o bar, quem se interessou e quem foi aparecem aqui depois que você publicar um jogo.'
              : 'Quem viu o bar e quem se interessou aparecem aqui depois que você publicar um jogo.'}
          </p>
          <div className="pn-acts">
            {canCreate ? (
              <button type="button" className="pn-btn pn-acid" onClick={onNew}>
                <Add size={20} />
                Publicar um jogo
              </button>
            ) : (
              <Link to="/admin/jogos" className="pn-btn pn-acid">
                Ver grade
              </Link>
            )}
          </div>
        </div>
      </section>
      <section className="pn-card pn-sec" aria-labelledby="pn-vem-t">
        <div className="pn-chd">
          <h3 id="pn-vem-t">Depois do primeiro jogo, aparece aqui</h3>
        </div>
        <ul className="pn-vem">
          <li>
            <b>Pessoas que viram o bar</b>
            <span>por dia, com o gráfico do período</span>
          </li>
          <li>
            <b>Se interessaram</b>
            <span>WhatsApp, rota e telefone</span>
          </li>
          <li>
            <b>Como cada jogo foi</b>
            <span>jogo a jogo, depois do fim</span>
          </li>
        </ul>
      </section>
      <SugestoesDeJogo
        className="pn-card pn-sgj"
        disabled={!canCreate}
        title={
          <div className="pn-chd">
            <h3>
              <Sparkle size={20} />
              Jogos que outros bares perto já marcaram
            </h3>
            <small>nos próximos 7 dias</small>
          </div>
        }
      />
    </>
  )
}

function AntesDoJogo({ game, now }: { game: AdminEvent; now: number }) {
  const { elite } = usePainel()
  const numbers = useEventNumbers().get(game.id)
  const until = untilGame(game.startsAt, now)
  const [home, away] = eventTitle(game).split(' × ')
  return (
    <>
      <section
        className="pn-now is-empty"
        aria-label="Seu primeiro jogo"
        data-passeio="numeros"
      >
        <div className="pn-now-l">
          <span className="pn-tag">
            SEU PRIMEIRO JOGO ·{' '}
            {diaDaSugestao(String(game.startsAt), now).toLocaleUpperCase(
              'pt-BR'
            )}{' '}
            {brasiliaTime(game.startsAt)}
          </span>
          <h2 className="pn-disp">
            {away ? (
              <>
                {home} <span>×</span> {away}
              </>
            ) : (
              home
            )}
          </h2>
          <p className="pn-until">
            <span className="sr-only">Faltam </span>
            <b>{until.value}</b>
            <small>{until.unit}</small>
            <span className="sr-only"> para o jogo</span>
          </p>
        </div>
      </section>
      {numbers ? (
        <section className="pn-card pn-sec" aria-labelledby="pn-ate-t">
          <div className="pn-chd">
            <h3 id="pn-ate-t">Até agora</h3>
          </div>
          <div className="pn-nums">
            <div>
              <b>{fmt(numbers.interested)}</b>
              <span>se interessaram</span>
            </div>
            <div>
              <b>{fmt(numbers.interestedLastDay)}</b>
              <span>nas últimas 24 h</span>
            </div>
            <div>
              <b>{fmt(numbers.barsInNeighborhood)}</b>
              <span>
                {numbers.barsInNeighborhood === 1
                  ? 'bar do bairro com ele'
                  : 'bares do bairro com ele'}
              </span>
            </div>
          </div>
          <p className="pn-note">
            Depois do jogo, aqui aparecem quantos viram o bar por ele
            {elite ? ', se interessaram e foram.' : ' e se interessaram.'}
          </p>
        </section>
      ) : null}
    </>
  )
}
