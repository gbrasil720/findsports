import {
  isoWeek,
  panelHeader,
  progress
} from '@findsports_oficial/api/lib/crm/panel'
import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { paysWith } from '@findsports_oficial/auth/stripe-plan'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { BarChart } from '@/components/houdini/charts'
import { greeting, useClock } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { dueLabel, taskGroup } from '@/components/houdini/tasks'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/comercial')({
  head: () => ({ meta: [{ title: 'Painel do Comercial · Houdini' }] }),
  component: PainelPage
})

type Overview = inferRouterOutputs<AppRouter>['houdiniCrmPanel']['overview']

// Telas dos PRs de Clientes e Tarefas: o tipo da rota chega com eles.
const CLIENTES = '/houdini/clientes'
const TAREFAS = '/houdini/tarefas'

const num = new Intl.NumberFormat('pt-BR')
const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0
})
const pct = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '—'

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro'
]

const STAGES: Record<string, string> = {
  lead: 'Lead',
  cold_call: 'Cold Call',
  negotiation: 'Em negociação',
  follow_up: 'Follow-up'
}

/** "jan" de "2026-01-01". */
const monthShort = (day: string) =>
  (MONTHS[Number(day.slice(5, 7)) - 1] ?? '').slice(0, 3)

function PainelPage() {
  const { admin } = Route.useRouteContext()
  const trpc = useTRPC()
  const now = useClock()
  const today = brasiliaDay(now)
  const [period, setPeriod] = useState(() => ({
    year: Number(today.slice(0, 4)),
    month: Number(today.slice(5, 7))
  }))
  const [chart, setChart] = useState<'revenue' | 'prospecting'>('revenue')
  const overview = useQuery({
    ...trpc.houdiniCrmPanel.overview.queryOptions(period),
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const o = overview.data
  const [hello, part] = greeting(now)
  const first = admin.name.split(' ')[0]
  const thisYear = Number(today.slice(0, 4))
  const years = Array.from({ length: thisYear + 2 - 2025 }, (_, i) => 2025 + i)
  const monthName = MONTHS[(o?.month ?? period.month) - 1]

  return (
    <div className="hd-page">
      <PageHead
        title={
          <span suppressHydrationWarning>
            {hello} {part}
            {first ? `, ${first}` : ''}
          </span>
        }
        summary={
          <span className="hd-mono" suppressHydrationWarning>
            {panelHeader(now)}
          </span>
        }
        actions={
          <>
            <label className="hd-sr" htmlFor="cm-month">
              Mês
            </label>
            <select
              id="cm-month"
              className="hd-select hd-cm-pick"
              value={period.month}
              onChange={(e) =>
                setPeriod({ ...period, month: Number(e.target.value) })
              }
            >
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m.charAt(0).toUpperCase() + m.slice(1)}
                </option>
              ))}
            </select>
            <label className="hd-sr" htmlFor="cm-year">
              Ano
            </label>
            <select
              id="cm-year"
              className="hd-select hd-cm-pick"
              value={period.year}
              onChange={(e) =>
                setPeriod({ ...period, year: Number(e.target.value) })
              }
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </>
        }
      />

      {overview.isError && !o ? (
        <Falhou onRetry={() => void overview.refetch()} />
      ) : !o ? (
        <div className="hd-numeros">
          <div className="hd-skeleton" style={{ height: 240 }} />
          <div className="hd-skeleton" style={{ height: 240 }} />
        </div>
      ) : (
        <div
          className="hd-numeros"
          aria-busy={overview.isFetching || undefined}
        >
          {overview.isError ? (
            <Falhou onRetry={() => void overview.refetch()} />
          ) : null}
          <div className="hd-num-pair">
            <Faturamento o={o} monthName={monthName ?? ''} />
            <section className="hd-card" aria-labelledby="cm-pipe-h">
              <div className="hd-card-hd">
                <div>
                  <h2 id="cm-pipe-h" className="hd-num-title">
                    Pipeline aberto
                  </h2>
                  <p className="hd-num-sub">
                    {(() => {
                      const open = o.pipeline.reduce((a, p) => a + p.n, 0)
                      return `${num.format(open)} ${open === 1 ? 'lead' : 'leads'}`
                    })()} fora de Fechado e Perdido
                  </p>
                </div>
                <Link to={CLIENTES} className="hd-link-quiet">
                  Abrir Clientes
                </Link>
              </div>
              <Pipeline pipeline={o.pipeline} />
            </section>
          </div>

          <section className="hd-card hd-num-mov" aria-labelledby="cm-chart-h">
            <div className="hd-num-fans-hd">
              <div>
                <h2 id="cm-chart-h" className="hd-num-title">
                  {chart === 'revenue'
                    ? `Faturamento novo em ${o.year}`
                    : `Prospecções por semana em ${monthName}`}
                </h2>
                <p className="hd-num-sub">
                  {chart === 'revenue'
                    ? 'por mês, assinaturas de bares ligados que começaram a pagar'
                    : `${num.format(o.prospecting.month)} no mês, sem contar troca de etapa`}
                </p>
              </div>
              <fieldset className="hd-seg" aria-label="O que o gráfico mostra">
                <button
                  type="button"
                  aria-pressed={chart === 'revenue'}
                  onClick={() => setChart('revenue')}
                >
                  Faturamento
                </button>
                <button
                  type="button"
                  aria-pressed={chart === 'prospecting'}
                  onClick={() => setChart('prospecting')}
                >
                  Prospecção
                </button>
              </fieldset>
            </div>
            {chart === 'revenue' ? (
              <BarChart
                points={o.revenue.byMonth}
                unit="de faturamento novo"
                label={`Faturamento novo por mês em ${o.year}`}
                format={(n) => brl.format(n)}
                tip={(n) => `${brl.format(n)} por mês`}
                name={monthShort}
                marked={o.revenue.byMonth[o.month - 1]?.day}
                height={170}
              />
            ) : (
              <BarChart
                points={o.prospecting.weeks}
                unit="prospecções"
                label={`Prospecções por semana em ${monthName}`}
                name={(day) => `Semana ${isoWeek(day)}`}
                height={170}
              />
            )}
          </section>

          <div className="hd-num-pair">
            <SessaoDeChamada
              callsToday={o.calls.today}
              callsWeek={o.calls.week}
              goal={o.goals.weeklyCalls}
            />
            <Metas o={o} monthName={monthName ?? ''} />
          </div>

          <div className="hd-num-pair">
            <section className="hd-card" aria-labelledby="cm-top-h">
              <div>
                <h2 id="cm-top-h" className="hd-num-title">
                  Maiores assinaturas
                </h2>
                <p className="hd-num-sub">bares ligados a leads, por mês</p>
              </div>
              {o.top.length ? (
                <div className="hd-feed">
                  {o.top.map((b) => (
                    <Link
                      key={b.barId}
                      to="/houdini/bares/$barId"
                      params={{ barId: b.barId }}
                    >
                      <span className="txt">
                        <b>{b.name}</b>
                        <small>
                          {PLAN_NAMES[b.plan]} · {paysWith(b.provider)}
                        </small>
                      </span>
                      <span className="end">{brl.format(b.mrr)}</span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="hd-empty">
                  Nenhum bar ligado a um lead está pagando ainda.
                </p>
              )}
            </section>
            <ProximaTarefa task={o.nextTask} now={now} />
          </div>
        </div>
      )}
    </div>
  )
}

function Falhou({ onRetry }: { onRetry: () => void }) {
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
      <span>Não foi possível ler o Painel.</span>
      <button type="button" className="hd-btn is-sm" onClick={onRetry}>
        Tentar de novo
      </button>
    </div>
  )
}

/**
 * Barra fina: `value` em %. Em 100 ou mais fica cheia em acid; acima de 100
 * mostra a marca de onde a meta ficou.
 */
function Track({ value, label }: { value: number; label: string }) {
  return (
    <span
      className="hd-cm-track"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(100, value)}
      aria-valuenow={value}
      data-over={value >= 100 || undefined}
    >
      {value > 0 ? (
        <span style={{ width: `${Math.min(100, value)}%` }} />
      ) : null}
      {value > 100 ? <i style={{ left: `${(100 / value) * 100}%` }} /> : null}
    </span>
  )
}

function Faturamento({ o, monthName }: { o: Overview; monthName: string }) {
  const r = o.revenue
  const goal = o.goals.monthlyNewRevenueReais
  const done = progress(r.newRevenue, goal)
  return (
    <section className="hd-card" aria-labelledby="cm-rev-h">
      <div className="hd-card-hd">
        <div>
          <h2 id="cm-rev-h" className="hd-num-title">
            Faturamento
          </h2>
          <p className="hd-num-total">
            <b>{brl.format(r.mrr)}</b> por mês hoje · {num.format(r.payingBars)}{' '}
            {r.payingBars === 1
              ? 'bar ligado pagando'
              : 'bares ligados pagando'}
          </p>
        </div>
        <Link to="/houdini/faturamento" className="hd-link-quiet">
          Ver faturamento
        </Link>
      </div>
      <div className="hd-cm-goal">
        <span className="lbl">Faturamento novo em {monthName}</span>
        <span className="hd-mono">
          {brl.format(r.newRevenue)}
          {goal ? ` / ${brl.format(goal)}` : ''}
        </span>
        {done === null ? (
          <span className="note">
            Sem meta.{' '}
            <Link to="/houdini/metas" className="hd-link">
              Defina uma meta em Metas
            </Link>
          </span>
        ) : (
          <>
            <span className="hd-mono pct" data-over={done >= 100 || undefined}>
              {done}%
            </span>
            <Track value={done} label="Faturamento novo contra a meta" />
          </>
        )}
      </div>
      <dl className="hd-num-kpis hd-cm-kpis">
        <div>
          <dt>Conversão da base</dt>
          <dd>{pct(r.closedLeads, r.totalLeads)}</dd>
        </div>
        <div>
          <dt>Ticket médio</dt>
          <dd>{r.payingBars ? brl.format(r.ticket) : '—'}</dd>
        </div>
        <div>
          <dt>Assinaturas novas</dt>
          <dd>{num.format(r.newSubscriptions)}</dd>
        </div>
      </dl>
    </section>
  )
}

function Pipeline({ pipeline }: { pipeline: Overview['pipeline'] }) {
  const total = pipeline.reduce((a, p) => a + p.n, 0)
  if (!total) {
    return (
      <p className="hd-empty">Nenhum lead em aberto. Cadastre em Clientes.</p>
    )
  }
  return (
    <ol className="hd-funil">
      {pipeline.map((p) => (
        <li key={p.status}>
          <span>{STAGES[p.status] ?? p.status}</span>
          <span className="track" aria-hidden="true">
            {p.n > 0 ? (
              <span style={{ width: `${(p.n / total) * 100}%` }} />
            ) : null}
          </span>
          <span className="hd-mono">{num.format(p.n)}</span>
          <span className="hd-mono pct">{pct(p.n, total)}</span>
        </li>
      ))}
    </ol>
  )
}

function Metas({ o, monthName }: { o: Overview; monthName: string }) {
  const rows = [
    {
      key: 'prospecting',
      label: 'Prospecções na semana',
      n: o.prospecting.week,
      goal: o.goals.weeklyProspecting
    },
    {
      key: 'leads',
      label: `Novos leads em ${monthName}`,
      n: o.newLeads,
      goal: o.goals.monthlyNewLeads
    },
    {
      key: 'meetings',
      label: `Reuniões agendadas em ${monthName}`,
      n: o.meetings,
      goal: o.goals.monthlyMeetings
    },
    {
      key: 'closed',
      label: `Negócios fechados em ${monthName}`,
      n: o.closed,
      goal: o.goals.monthlyClosed
    }
  ]
  return (
    <section className="hd-card" aria-labelledby="cm-goals-h">
      <div className="hd-card-hd">
        <h2 id="cm-goals-h" className="hd-num-title">
          Progresso das metas
        </h2>
        <Link to="/houdini/metas" className="hd-link-quiet">
          Mudar metas
        </Link>
      </div>
      {rows.map((r) => {
        const done = progress(r.n, r.goal)
        return (
          <div key={r.key} className="hd-cm-goal">
            <span className="lbl">{r.label}</span>
            <span className="hd-mono">
              {num.format(r.n)}
              {r.goal ? ` / ${num.format(r.goal)}` : ''}
            </span>
            <span
              className="hd-mono pct"
              data-over={(done ?? 0) >= 100 || undefined}
            >
              {done === null ? 'sem meta' : `${done}%`}
            </span>
            <Track value={done ?? 0} label={r.label} />
          </div>
        )
      })}
    </section>
  )
}

function ProximaTarefa({
  task,
  now
}: {
  task: Overview['nextTask']
  now: Date
}) {
  const late = task
    ? taskGroup({ ...task, doneAt: null }, now) === 'overdue'
    : false
  return (
    <section className="hd-card" aria-labelledby="cm-task-h">
      <div className="hd-card-hd">
        <h2 id="cm-task-h" className="hd-num-title">
          Próxima tarefa
        </h2>
        <Link to={TAREFAS} className="hd-link-quiet">
          Ver tarefas
        </Link>
      </div>
      {task ? (
        <div className="hd-feed">
          <Link to={TAREFAS}>
            <span className="ic">
              <Icon name="check" />
            </span>
            <span className="txt">
              <b>{task.title}</b>
              <small>
                {task.company}
                {task.type ? ` · ${task.type}` : ''}
                {task.dueAt
                  ? ` · ${dueLabel(task.dueAt, task.dueAllDay, now)}`
                  : ''}
              </small>
            </span>
            {late ? (
              <span className="end" data-tone="live">
                atrasada
              </span>
            ) : null}
          </Link>
        </div>
      ) : (
        <p className="hd-empty">Nada a fazer por enquanto.</p>
      )}
    </section>
  )
}

/* ---------- Sessão de chamada ---------- */

type Sessao = {
  /** Quando a sessão começou (o primeiro play ou a primeira ligação). */
  startedAt: string | null
  /** O tempo já parado, em ms. */
  elapsedMs: number
  /** Rodando desde (epoch ms); `null` em pausa. */
  runningSince: number | null
  calls: number
}

const EMPTY: Sessao = {
  startedAt: null,
  elapsedMs: 0,
  runningSince: null,
  calls: 0
}
const STORAGE_KEY = 'houdini.crm.call-session'

function readSessao(): Sessao {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY
    const s = JSON.parse(raw) as Partial<Sessao>
    return {
      startedAt: typeof s.startedAt === 'string' ? s.startedAt : null,
      elapsedMs: Number(s.elapsedMs) || 0,
      runningSince: Number(s.runningSince) || null,
      calls: Math.max(0, Math.floor(Number(s.calls) || 0))
    }
  } catch {
    return EMPTY
  }
}

function writeSessao(s: Sessao) {
  try {
    if (s === EMPTY) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  } catch {
    // Sem armazenamento (aba anônima, bloqueado): vive só nesta aba.
  }
}

/** "00:12:05". */
function clock(ms: number) {
  const total = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
}

/**
 * O cronômetro vive no navegador até salvar: recarregar a página não o
 * perde (`localStorage`), e só o "Salvar" grava a sessão no servidor.
 */
function SessaoDeChamada({
  callsToday,
  callsWeek,
  goal
}: {
  callsToday: number
  callsWeek: number
  goal: number
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [s, setS] = useState<Sessao>(EMPTY)
  const [tick, setTick] = useState(() => Date.now())
  // Lido depois da hidratação: o servidor não tem o `localStorage`.
  useEffect(() => setS(readSessao()), [])
  useEffect(() => {
    if (!s.runningSince) return
    const timer = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [s.runningSince])

  const update = (next: Sessao) => {
    setS(next)
    writeSessao(next)
    setTick(Date.now())
  }
  const elapsed =
    s.elapsedMs + (s.runningSince ? Math.max(0, tick - s.runningSince) : 0)
  const empty = !s.calls && elapsed < 1000
  const save = useMutation(
    trpc.houdiniCrmPanel.sessions.save.mutationOptions({
      onSuccess: async () => {
        update(EMPTY)
        toast.success('Sessão salva. Anotado no Grimório.')
        await queryClient.invalidateQueries({
          queryKey: trpc.houdiniCrmPanel.pathKey()
        })
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível salvar a sessão.')
        )
    })
  )

  const start = () => {
    const at = Date.now()
    update({
      ...s,
      startedAt: s.startedAt ?? new Date(at).toISOString(),
      runningSince: at
    })
  }
  const pause = () => update({ ...s, elapsedMs: elapsed, runningSince: null })
  const call = () =>
    update({
      ...s,
      startedAt: s.startedAt ?? new Date().toISOString(),
      calls: s.calls + 1
    })
  const week = callsWeek + s.calls
  const done = progress(week, goal)

  return (
    <section className="hd-card" aria-labelledby="cm-call-h">
      <div className="hd-card-hd">
        <h2 id="cm-call-h" className="hd-num-title">
          Sessão de chamada
        </h2>
        <span className="meta hd-mono">
          {num.format(callsToday + s.calls)} hoje
        </span>
      </div>
      <div className="hd-cm-timer">
        <span
          className="time"
          role="timer"
          aria-label="Tempo da sessão"
          data-on={s.runningSince ? true : undefined}
        >
          {clock(elapsed)}
        </span>
        <span className="calls">
          <b className="hd-mono">{num.format(s.calls)}</b>{' '}
          {s.calls === 1 ? 'ligação' : 'ligações'} na sessão
        </span>
      </div>
      <div className="hd-cm-ctrl">
        <button
          type="button"
          className="hd-btn hd-cm-play"
          aria-label={s.runningSince ? 'Pausar' : 'Começar'}
          onClick={s.runningSince ? pause : start}
        >
          <Icon name={s.runningSince ? 'pause' : 'play'} size={18} />
        </button>
        <button type="button" className="hd-btn hd-btn-ink" onClick={call}>
          Registrar ligação
        </button>
        <button
          type="button"
          className="hd-btn"
          disabled={empty || save.isPending}
          onClick={() => update(EMPTY)}
        >
          Zerar
        </button>
        <button
          type="button"
          className="hd-btn hd-btn-primary"
          disabled={empty || save.isPending}
          onClick={() =>
            save.mutate({
              startedAt: s.startedAt ?? new Date().toISOString(),
              durationSeconds: Math.floor(elapsed / 1000),
              calls: s.calls
            })
          }
        >
          {save.isPending ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
      <div className="hd-cm-goal">
        <span className="lbl">Ligações na semana</span>
        <span className="hd-mono">
          {num.format(week)}
          {goal ? ` / ${num.format(goal)}` : ''}
        </span>
        <span
          className="hd-mono pct"
          data-over={(done ?? 0) >= 100 || undefined}
        >
          {done === null ? 'sem meta' : `${done}%`}
        </span>
        <Track value={done ?? 0} label="Ligações na semana contra a meta" />
      </div>
    </section>
  )
}
