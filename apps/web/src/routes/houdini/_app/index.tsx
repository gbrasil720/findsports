import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { BRASILIA_TIME_ZONE } from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { BarChart, LineChart, Spark } from '@/components/houdini/charts'
import {
  ago,
  formatDate,
  formatDateTime,
  formatTime,
  when
} from '@/components/houdini/format'
import {
  describe as describeGrimorio,
  type GrimorioEntry
} from '@/components/houdini/grimorio'
import { Icon, type IconName } from '@/components/houdini/icons'
import { HoudiniShell, PageHead } from '@/components/houdini/shell'
import { countLabel } from '@/lib/plural'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/')({
  head: () => ({ meta: [{ title: 'Houdini' }] }),
  component: InicioPage
})

const TZ = BRASILIA_TIME_ZONE

/** "Boa <em>noite</em>." pela hora de Brasília. */
function greeting(now = new Date()) {
  const hour = Number(
    now.toLocaleString('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: TZ
    })
  )
  if (hour < 5 || hour >= 18) return ['Boa', 'noite'] as const
  if (hour < 12) return ['Bom', 'dia'] as const
  return ['Boa', 'tarde'] as const
}

/**
 * A hora do cabeçalho anda sozinha; no servidor e na hidratação sai a mesma
 * (a do render), e o minuto seguinte só chega no cliente.
 */
function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

type Coelho = inferRouterOutputs<AppRouter>['houdini']['coelhos'][number]
type Pede = inferRouterOutputs<AppRouter>['houdini']['pedeAMao']

const NEW_ACCOUNT: Record<string, string> = {
  fan: 'torcedor novo',
  pub: 'dono novo',
  admin: 'admin novo'
}

/** Os mesmos títulos dos cartões do Bastidores. */
const JOB_TITLES: Record<string, string> = {
  bar_plans: 'Reconciliação diária',
  analytics_retention: 'Limpeza dos analytics',
  ai_stale_runs: 'Execuções presas da IA',
  bar_notices: 'Avisos da semana dos bares',
  weekly_games: 'Jogos da semana',
  media_cleanup: 'Fotos sem confirmar'
}

/** "2 fotos, 1 descrição e 3 comentários", só o que tem. */
function reviewLabel({
  photos,
  descriptions,
  comments
}: {
  photos: number
  descriptions: number
  comments: number
}) {
  const parts = [
    photos ? countLabel(photos, 'foto', 'fotos') : null,
    descriptions ? countLabel(descriptions, 'descrição', 'descrições') : null,
    comments ? countLabel(comments, 'comentário', 'comentários') : null
  ].filter((part): part is string => Boolean(part))
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}`
    : (parts[0] ?? '')
}

const reviewTotal = (r: {
  photos: number
  descriptions: number
  comments: number
}) => r.photos + r.descriptions + r.comments

const num = new Intl.NumberFormat('pt-BR')

/** "Quarta, 3 de dezembro", no calendário de Brasília. */
function longToday(now: Date) {
  const text = now.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: TZ
  })
  const [weekday, ...rest] = text.split(', ')
  const day = (weekday ?? '').replace('-feira', '')
  return `${day.charAt(0).toUpperCase()}${day.slice(1)}, ${rest.join(', ')}`
}

const ALL = {
  key: 'all',
  label: 'Tudo',
  title: 'Contas novas e presenças por dia'
} as const

const CHARTS = [
  {
    key: 'fans',
    label: 'Torcedores',
    unit: 'torcedores',
    title: 'Torcedores novos por dia'
  },
  { key: 'bars', label: 'Bares', unit: 'bares', title: 'Bares novos por dia' },
  {
    key: 'attendances',
    label: 'Presenças',
    unit: 'presenças',
    title: 'Presenças marcadas por dia'
  }
] as const

function InicioPage() {
  const { admin } = Route.useRouteContext()
  const trpc = useTRPC()
  const quiet = { meta: { errorToast: false } } as const
  const now = useClock()
  const overview = useQuery({
    ...trpc.houdini.overview.queryOptions(),
    staleTime: 30_000,
    ...quiet
  })
  const numbers = useQuery({
    ...trpc.houdini.numeros.overview.queryOptions({ days: 30 }),
    staleTime: 30_000,
    ...quiet
  })
  const pede = useQuery({ ...trpc.houdini.pedeAMao.queryOptions(), ...quiet })
  const coelhos = useQuery({
    ...trpc.houdini.coelhos.queryOptions({ limit: 8 }),
    refetchInterval: 60_000,
    ...quiet
  })
  const grimorio = useQuery({
    ...trpc.grimorio.list.queryOptions({ limit: 8 }),
    ...quiet
  })
  const [chart, setChart] = useState<
    (typeof CHARTS)[number]['key'] | typeof ALL.key
  >(ALL.key)
  const o = overview.data
  const n = numbers.data
  const [hello] = greeting(now)
  const first = admin.name.split(' ')[0]

  const attendances = n?.series.attendances.map((d) => d.n) ?? []
  const week = attendances.slice(-7).reduce((a, b) => a + b, 0)
  const lastWeek = attendances.slice(-14, -7).reduce((a, b) => a + b, 0)
  const change = lastWeek
    ? Math.round(((week - lastWeek) / lastWeek) * 100)
    : null
  // Total de torcedores dia a dia: o de hoje menos os que entraram depois.
  const fanTotals = (() => {
    if (!n) return []
    let total = n.fans.total
    return n.series.fans
      .map((d) => d.n)
      .reverse()
      .map((added) => {
        const value = total
        total -= added
        return value
      })
      .reverse()
  })()
  const single = CHARTS.find((c) => c.key === chart)
  const current = single ?? ALL
  const points = single ? (n?.series[single.key] ?? []) : []
  const sum = points.reduce((a, p) => a + p.n, 0)

  return (
    <HoudiniShell>
      <div className="hd-page">
        <PageHead
          title={
            <span suppressHydrationWarning>
              {hello} {greeting(now)[1]}
              {first ? `, ${first}` : ''}
            </span>
          }
          summary={
            <span suppressHydrationWarning>
              {longToday(now)}.
              {o ? (
                <>
                  {' '}
                  Desde ontem{' '}
                  {o.people.novas + o.bars.novos === 1 ? 'entrou' : 'entraram'}{' '}
                  {countLabel(o.people.novas, 'conta', 'contas')} e{' '}
                  {countLabel(o.bars.novos, 'bar', 'bares')}.
                </>
              ) : null}
            </span>
          }
        />

        <section className="hd-stats" aria-label="Números de hoje">
          <Link to="/houdini/numeros" className="hd-stat">
            <span className="lbl">Torcedores</span>
            <span className="num">{n ? num.format(n.fans.total) : '—'}</span>
            <span className="foot">
              <span>{n ? `+${num.format(n.fans.novos)} em 30 dias` : ' '}</span>
              <Spark values={fanTotals} />
            </span>
          </Link>
          <Link to="/houdini/bares" className="hd-stat">
            <span className="lbl">Bares no ar</span>
            <span className="num">{o ? num.format(o.bars.noAr) : '—'}</span>
            <span className="foot">
              {o ? `${num.format(o.bars.emTeste)} em teste` : ' '}
            </span>
          </Link>
          <Link to="/houdini/numeros" className="hd-stat">
            <span className="lbl">Pagando</span>
            <span className="num">{o ? num.format(o.bars.pagando) : '—'}</span>
            <span className="foot">
              {n ? `${n.revenue.card} cartão · ${n.revenue.pix} Pix` : ' '}
            </span>
          </Link>
          <Link to="/houdini/numeros" className="hd-stat">
            <span className="lbl">Presenças na semana</span>
            <span className="num">{n ? num.format(week) : '—'}</span>
            <span className="foot">
              <span>
                {change === null
                  ? 'sem a semana anterior'
                  : `${change >= 0 ? '+' : ''}${change}% sobre a anterior`}
              </span>
              <Spark values={attendances} />
            </span>
          </Link>
        </section>

        <section
          aria-labelledby="chart-h"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div className="hd-head" style={{ alignItems: 'center' }}>
            <div className="hd-head-text" style={{ gap: 4 }}>
              <h2 id="chart-h" className="hd-h2">
                {current.title}
              </h2>
              <span className="hd-small" style={{ fontSize: 13 }}>
                {n && single ? (
                  <>
                    <b className="hd-mono">{num.format(sum)}</b> nos últimos 30
                    dias, média de{' '}
                    <b className="hd-mono">
                      {(sum / 30).toLocaleString('pt-BR', {
                        maximumFractionDigits: 1
                      })}
                    </b>{' '}
                    por dia
                  </>
                ) : (
                  'Últimos 30 dias'
                )}
              </span>
            </div>
            <div className="hd-actions" style={{ gap: 16 }}>
              <fieldset className="hd-seg" aria-label="O que o gráfico mostra">
                {[ALL, ...CHARTS].map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={chart === c.key}
                    onClick={() => setChart(c.key)}
                  >
                    {c.label}
                  </button>
                ))}
              </fieldset>
              <Link to="/houdini/numeros" className="hd-link-quiet">
                Ver todos os números
              </Link>
            </div>
          </div>
          {numbers.isError ? (
            <ErroBloco
              message="Não foi possível ler os números."
              onRetry={() => void numbers.refetch()}
            />
          ) : n && single ? (
            <BarChart
              points={points}
              unit={single.unit}
              label={single.title}
              height={150}
            />
          ) : n ? (
            <LineChart
              series={CHARTS.map((c) => ({
                key: c.key,
                label: c.label,
                points: n.series[c.key]
              }))}
              label={ALL.title}
              height={150}
            />
          ) : (
            <div className="hd-skeleton" style={{ height: 172 }} />
          )}
        </section>

        <div className="hd-cols" style={{ gap: 48 }}>
          <PedeAMao
            data={pede.data}
            loading={pede.isLoading}
            failed={pede.isError}
            onRetry={() => void pede.refetch()}
            fantasmas={o?.fantasmas ?? 0}
          />
          <Acontecendo
            coelhos={coelhos.data}
            grimorio={grimorio.data?.entries}
            adminId={admin.id}
            loading={coelhos.isLoading || grimorio.isLoading}
            failed={coelhos.isError || grimorio.isError}
            onRetry={() => {
              if (coelhos.isError) void coelhos.refetch()
              if (grimorio.isError) void grimorio.refetch()
            }}
            now={now}
          />
        </div>
      </div>
    </HoudiniShell>
  )
}

function ErroBloco({
  message,
  onRetry
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div
      className="hd-card"
      role="alert"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}
    >
      <span>{message}</span>
      <button type="button" className="hd-btn is-sm" onClick={onRetry}>
        Tentar de novo
      </button>
    </div>
  )
}

/**
 * "Pede a sua mão": o que só sai com alguém agindo. Cada linha some quando
 * o problema deixa de existir (a consulta é refeita depois de cada truque).
 */
function PedeAMao({
  data,
  loading,
  failed,
  onRetry,
  fantasmas
}: {
  data?: Pede
  loading: boolean
  failed: boolean
  onRetry: () => void
  fantasmas: number
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refresh = () =>
    Promise.all(
      [trpc.houdini, trpc.adminBars, trpc.grimorio].map((r) =>
        queryClient.invalidateQueries({ queryKey: r.pathKey() })
      )
    )
  const sync = useMutation(
    trpc.adminBars.syncSearchPlan.mutationOptions({
      onSuccess: async (result, input) => {
        const name = data?.drift.find((b) => b.id === input.barId)?.name
        toast.success(
          `Busca${name ? ` de ${name}` : ''} em ${PLAN_NAMES[result.after]} agora. Anotado no Grimório.`
        )
        await refresh()
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível arrumar a busca.')
        )
    })
  )
  const extend = useMutation(
    trpc.adminBars.extendTrial.mutationOptions({
      onSuccess: async (result) => {
        toast.success(
          `Teste até ${result.currentPeriodEnd ? formatDateTime(result.currentPeriodEnd) : '—'}.`
        )
        await refresh()
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível estender o teste.')
        )
    })
  )
  const busy = (barId: string) =>
    (sync.isPending && sync.variables?.barId === barId) ||
    (extend.isPending && extend.variables?.barId === barId)

  type Row = {
    key: string
    icon: IconName
    title: ReactNode
    sub: ReactNode
    end?: ReactNode
    /** Botão que resolve ali mesmo; sem ele, a linha leva à tela. */
    action?: ReactNode
    to?: ToSection
  }
  const rows: Row[] = data
    ? [
        ...data.endingToday.map((b): Row => {
          const end = b.currentPeriodEnd ? new Date(b.currentPeriodEnd) : null
          return {
            key: `trial:${b.id}`,
            icon: 'hourglass',
            title: (
              <>
                {b.name}:{' '}
                {end && end > new Date()
                  ? `o teste acaba hoje às ${formatTime(end)}`
                  : 'o teste venceu'}
              </>
            ),
            sub: countLabel(b.upcomingGames, 'jogo marcado', 'jogos marcados'),
            end: (
              <span className="hd-pill" data-tone="acid">
                hoje
              </span>
            ),
            action: (
              <button
                type="button"
                className="hd-btn is-sm"
                disabled={sync.isPending || extend.isPending}
                onClick={() => extend.mutate({ barId: b.id, days: 14 })}
              >
                {busy(b.id) ? 'Estendendo…' : '+14 dias'}
              </button>
            )
          }
        }),
        ...data.pastDue.map(
          (b): Row => ({
            key: `due:${b.id}`,
            icon: 'warn',
            title: <>{b.name} não pagou a fatura</>,
            sub: `Plano ${PLAN_NAMES[b.plan]}`,
            end: <span data-tone="live">atrasada</span>,
            to: { to: '/houdini/bares/$barId', params: { barId: b.id } }
          })
        ),
        ...(reviewTotal(data.review)
          ? [
              {
                key: 'review',
                icon: 'eye',
                title: `${reviewTotal(data.review)} na revisão`,
                sub: reviewLabel(data.review),
                to: { to: '/houdini/revisao' }
              } satisfies Row
            ]
          : []),
        ...data.jobs.map(
          (j): Row => ({
            key: `job:${j.job}`,
            icon: 'history',
            title: `${JOB_TITLES[j.job] ?? j.job} falhou`,
            sub: `Rodou ${when(j.startedAt)}${j.error ? ` · ${j.error}` : ''}`,
            end: <span data-tone="live">falhou</span>,
            to: { to: '/houdini/bastidores' }
          })
        ),
        ...(data.stuckAi
          ? [
              {
                key: 'ai:stuck',
                icon: 'spark',
                title: `${countLabel(data.stuckAi, 'execução da IA', 'execuções da IA')} ${data.stuckAi === 1 ? 'presa' : 'presas'}`,
                sub: 'Rodando há mais de 1 h',
                to: { to: '/houdini/bastidores' }
              } satisfies Row
            ]
          : []),
        ...data.drift.map(
          (b): Row => ({
            key: `drift:${b.id}`,
            icon: 'search',
            title: <>Busca desatualizada em {b.name}</>,
            sub: `Plano ${PLAN_NAMES[b.expectedSearchPlan]}, busca em ${PLAN_NAMES[b.barPlan]}`,
            action: (
              <button
                type="button"
                className="hd-btn is-sm"
                disabled={sync.isPending || extend.isPending}
                onClick={() => sync.mutate({ barId: b.id })}
              >
                {busy(b.id) ? 'Arrumando…' : 'Arrumar agora'}
              </button>
            )
          })
        ),
        ...(fantasmas
          ? [
              {
                key: 'ghosts',
                icon: 'ghost',
                title: countLabel(fantasmas, 'fantasma', 'fantasmas'),
                sub: 'Bares no ar sem registrar código',
                to: { to: '/houdini/fantasmas' }
              } satisfies Row
            ]
          : []),
        ...(data.endingLater
          ? [
              {
                key: 'week-trials',
                icon: 'hourglass',
                title: `${data.endingLater} ${data.endingLater === 1 ? 'teste acaba' : 'testes acabam'} na semana`,
                sub: 'Na Ampulheta, dia a dia',
                to: { to: '/houdini/ampulheta' }
              } satisfies Row
            ]
          : [])
      ]
    : []

  return (
    <section className="grow" aria-labelledby="pede-h">
      <div className="hd-section-hd">
        <h2 id="pede-h">Pede a sua mão</h2>
        {rows.length ? <span className="meta">{rows.length}</span> : null}
      </div>
      {failed && !data ? (
        <ErroBloco
          message="Não foi possível ver o que pede a sua mão."
          onRetry={onRetry}
        />
      ) : rows.length ? (
        <div className="hd-feed">
          {rows.map((row) => {
            const body = (
              <>
                <span className="ic">
                  <Icon name={row.icon} size={18} strokeWidth={1.75} />
                </span>
                <span className="txt">
                  <b>{row.title}</b>
                  <small>{row.sub}</small>
                </span>
                {row.end || row.action || row.to ? (
                  <span className="end">
                    {row.end}
                    {row.action}
                    {row.to ? <Icon name="next" size={16} /> : null}
                  </span>
                ) : null}
              </>
            )
            return row.to ? (
              <Link key={row.key} {...row.to}>
                {body}
              </Link>
            ) : (
              <div key={row.key}>{body}</div>
            )
          })}
        </div>
      ) : (
        <p className="hd-small" style={{ margin: 0 }}>
          {loading ? 'Olhando a cartola…' : 'Nada pede a sua mão agora.'}
        </p>
      )}
    </section>
  )
}

type ToSection =
  | { to: '/houdini/bares/$barId'; params: { barId: string } }
  | {
      to:
        | '/houdini/revisao'
        | '/houdini/bastidores'
        | '/houdini/fantasmas'
        | '/houdini/ampulheta'
    }

/** Uma frase por coisa: quem, o que fez, e a linha de baixo. */
function describeCoelho(c: Coelho): {
  who: string
  did: string
  sub: string
  opens: { pessoa: string } | { bar: string }
} {
  if (c.type === 'person') {
    const city = c.cityName
      ? `${c.cityName}${c.cityUf ? `/${c.cityUf}` : ''}`
      : null
    return {
      who: c.name,
      did: 'criou conta',
      sub: [NEW_ACCOUNT[c.role] ?? 'conta', c.role === 'fan' ? city : null]
        .filter(Boolean)
        .join(' · '),
      opens: { pessoa: c.id }
    }
  }
  if (c.type === 'bar') {
    return {
      who: c.name,
      did: 'cadastrou o bar',
      sub: `${c.neighborhood}, ${c.city}`,
      opens: { bar: c.id }
    }
  }
  const opens = { bar: c.barId }
  const plan = PLAN_NAMES[c.plan]
  const until = c.currentPeriodEnd ? formatDate(c.currentPeriodEnd) : null
  switch (c.status) {
    case 'past_due':
      return {
        who: c.barName,
        did: 'não pagou a fatura',
        sub: `Plano ${plan}`,
        opens
      }
    case 'active':
      return {
        who: c.barName,
        did: `assina o ${plan}`,
        sub: 'assinatura em dia',
        opens
      }
    case 'trialing':
      return c.stripe
        ? {
            who: c.barName,
            did: `contratou o ${plan}`,
            sub: until ? `cobra em ${until}` : 'no cartão',
            opens
          }
        : {
            who: c.barName,
            did: `testa o ${plan}`,
            sub: until ? `até ${until}` : 'teste do cadastro',
            opens
          }
    default:
      return {
        who: c.barName,
        did: 'encerrou a assinatura',
        sub: `Plano ${plan}`,
        opens
      }
  }
}

/**
 * "Acabou de acontecer": contas, bares e assinaturas novas, e o que o
 * Houdini fez, numa linha do tempo só.
 */
function Acontecendo({
  coelhos,
  grimorio,
  adminId,
  loading,
  failed,
  onRetry,
  now
}: {
  coelhos?: Coelho[]
  grimorio?: GrimorioEntry[]
  adminId: string
  loading: boolean
  failed: boolean
  onRetry: () => void
  now: Date
}) {
  const items = [
    ...(coelhos ?? []).map((c) => {
      const d = describeCoelho(c)
      return {
        key: `${c.type}:${c.id}`,
        at: new Date(c.at),
        body: (
          <>
            <b>{d.who}</b> {d.did}
          </>
        ),
        sub: d.sub,
        opens: d.opens as { pessoa: string } | { bar: string } | null
      }
    }),
    ...(grimorio ?? []).map((g) => ({
      key: `grim:${g.id}`,
      at: new Date(g.createdAt),
      body: (
        <>
          <b>{g.actorId === adminId ? 'Você' : g.actorName}</b>{' '}
          {describeGrimorio(g).text}
        </>
      ),
      sub: 'Grimório',
      opens: null
    }))
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 8)

  return (
    <section className="side" aria-labelledby="agora-h">
      <div className="hd-section-hd">
        <h2 id="agora-h">Acabou de acontecer</h2>
        <span
          className="meta"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontFamily: 'var(--hd-sans)'
          }}
        >
          <span className="hd-dot" data-tone="live" />
          ao vivo
        </span>
      </div>
      {items.length ? (
        <div className="hd-feed">
          {items.map((item) => {
            const body = (
              <>
                <span className="txt">
                  <span>{item.body}</span>
                  <small>{item.sub}</small>
                </span>
                <span className="end">
                  <time
                    dateTime={item.at.toISOString()}
                    suppressHydrationWarning
                  >
                    {ago(item.at, now)}
                  </time>
                </span>
              </>
            )
            if (!item.opens)
              return (
                <Link key={item.key} to="/houdini/grimorio">
                  {body}
                </Link>
              )
            return 'pessoa' in item.opens ? (
              <Link key={item.key} to="/houdini/pessoas" search={item.opens}>
                {body}
              </Link>
            ) : (
              <Link key={item.key} to="/houdini/bares" search={item.opens}>
                {body}
              </Link>
            )
          })}
        </div>
      ) : failed ? null : (
        <p className="hd-small" style={{ margin: 0 }}>
          {loading ? 'Contando coelhos…' : 'Nada aconteceu ainda.'}
        </p>
      )}
      {failed ? (
        <ErroBloco
          message={
            items.length
              ? 'Uma parte do que aconteceu não carregou.'
              : 'Não foi possível ler o que aconteceu.'
          }
          onRetry={onRetry}
        />
      ) : null}
    </section>
  )
}
