import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import type { ReactNode } from 'react'
import { toast } from 'sonner'

import { ago, formatDateTime, shortDay } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

type Status = inferRouterOutputs<AppRouter>['bastidores']['status']
type Job = Status['jobs'][number]
type JobName = Job['job']
type Run = Job['recent'][number]
type Outcome = Run['outcome']

const JOB_NAMES: readonly JobName[] = [
  'bar_plans',
  'analytics_retention',
  'ai_stale_runs',
  'bar_notices',
  'area_alerts',
  'weekly_games',
  'media_cleanup'
]

export const Route = createFileRoute('/houdini/_app/bastidores')({
  head: () => ({ meta: [{ title: 'Bastidores · Houdini' }] }),
  validateSearch: (search: Record<string, unknown>): { rotina?: JobName } =>
    JOB_NAMES.includes(search.rotina as JobName)
      ? { rotina: search.rotina as JobName }
      : {},
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(
      context.trpc.bastidores.status.queryOptions()
    )
  },
  component: BastidoresPage
})

type Result = Record<string, unknown> & {
  errors?: string[]
  errorCount?: number
  skipped?: string
}

const num = (v: unknown) => (typeof v === 'number' ? v : undefined)
const jogos = (v: unknown) => {
  const n = num(v) ?? 0
  return `${n} ${n === 1 ? 'jogo' : 'jogos'}`
}
const resultOf = (run: Run | null | undefined) => (run?.result ?? {}) as Result

/** Nome, frase da linha e o que a rotina faz, para a ficha. */
const JOBS: Record<
  JobName,
  {
    title: string
    sub: string
    about: string
    /** O número que vai ao lado do "há 18 h" na linha. */
    tally?: (r: Result) => string | null
    /** Dois números da última passada, na ficha. */
    stats: (r: Result) => Array<{ k: string; v: string }>
    /** A linha de uma execução em "Últimas execuções". */
    line?: (r: Result) => string
  }
> = {
  bar_plans: {
    title: 'Reconciliação dos planos',
    sub: 'Corrige o plano na busca e tira do ar teste vencido',
    about:
      'Toda madrugada confere o plano de cada bar com a assinatura: corrige a busca e tira do ar quem ficou sem teste e sem assinatura.',
    tally: (r) =>
      num(r.updated) === undefined ? null : `${r.updated} corrigidos`,
    stats: (r) => [
      { k: 'Corrigidos', v: String(num(r.updated) ?? '—') },
      { k: 'Tirados do ar', v: String(num(r.offAir) ?? '—') }
    ],
    line: (r) =>
      `${num(r.updated) ?? 0} corrigidos · ${num(r.offAir) ?? 0} fora do ar`
  },
  analytics_retention: {
    title: 'Limpeza dos analytics',
    sub: 'Consolida os dias e apaga eventos antigos',
    about:
      'Consolida os números de cada dia e apaga os eventos que passaram do prazo de cada plano.',
    stats: (r) => [
      { k: 'Dias consolidados', v: String(num(r.diasFinalizados) ?? '—') },
      { k: 'Eventos apagados', v: String(num(r.eventosApagados) ?? '—') }
    ],
    line: (r) =>
      `${num(r.diasFinalizados) ?? 0} dias · ${num(r.eventosApagados) ?? 0} eventos apagados`
  },
  ai_stale_runs: {
    title: 'Execuções presas da IA',
    sub: 'Fecha resposta da IA que não terminou em 1 h',
    about:
      'Resposta da IA que começou e não terminou em uma hora sai como erro, sem descontar do limite de quem perguntou.',
    tally: (r) => (num(r.closed) === undefined ? null : `${r.closed} presas`),
    stats: (r) => [{ k: 'Encerradas', v: String(num(r.closed) ?? '—') }],
    line: (r) => `${num(r.closed) ?? 0} encerradas`
  },
  bar_notices: {
    title: 'Avisos da semana dos bares',
    sub: 'E-mails das segundas: resumo e grade vazia',
    about:
      'Os e-mails das segundas para o dono do bar: o resumo da semana e o aviso de grade vazia. Também o lembrete do Pix escolhido no teste.',
    stats: (r) => [
      { k: 'Resumos', v: String(num(r.weeklySummaries) ?? '—') },
      { k: 'Grade vazia', v: String(num(r.emptySchedules) ?? '—') }
    ],
    line: (r) =>
      `${num(r.weeklySummaries) ?? 0} resumos · ${num(r.emptySchedules) ?? 0} grade vazia`
  },
  area_alerts: {
    title: 'Avisos de jogo por perto',
    sub: 'O "Avisar quando tiver" que não saiu na hora',
    about:
      'O e-mail do "Avisar quando tiver" sai quando o bar publica o jogo. Aqui saem os que ficaram sem cota ou falharam.',
    tally: (r) => (num(r.sent) === undefined ? null : `${r.sent} enviados`),
    stats: (r) => [
      { k: 'Enviados', v: String(num(r.sent) ?? '—') },
      { k: 'Esperando cota', v: String(num(r.waiting) ?? '—') }
    ],
    line: (r) =>
      `${num(r.sent) ?? 0} enviados · ${num(r.waiting) ?? 0} esperando cota`
  },
  weekly_games: {
    title: 'Jogos da semana',
    sub: 'Monta aos domingos, canal às quintas',
    about:
      'Monta aos domingos a semana que começa e procura o canal que faltou às quintas.',
    tally: (r) => (num(r.games) === undefined ? null : `${r.games} jogos`),
    stats: (r) => [
      { k: 'Jogos achados', v: String(num(r.games) ?? '—') },
      {
        k: 'Custo',
        v:
          num(r.costUsd) === undefined
            ? '—'
            : `US$ ${(r.costUsd as number).toFixed(2).replace('.', ',')}`
      }
    ],
    line: (r) =>
      r.mode === 'catalog'
        ? `monta · ${jogos(r.games)}, ${num(r.extractions) ?? 0} de ${num(r.pages) ?? 0} páginas`
        : `procura do canal · ${jogos(r.games)}`
  },
  media_cleanup: {
    title: 'Fotos sem confirmar',
    sub: 'Apaga do bucket o upload que ficou 24 h solto',
    about:
      'Arquivo assinado há mais de 24 h que nunca virou foto do bar nem avatar sai do bucket, 100 por noite.',
    tally: (r) =>
      num(r.removed) === undefined ? null : `${r.removed} apagadas`,
    stats: (r) => [{ k: 'Apagadas', v: String(num(r.removed) ?? '—') }],
    line: (r) =>
      `${num(r.removed) ?? 0} apagadas · ${num(r.failed) ?? 0} falharam`
  }
}

const OUTCOME: Record<Outcome, { label: string; tone?: 'live' | 'sand' }> = {
  ok: { label: 'ok' },
  errors: { label: 'com erros', tone: 'sand' },
  skipped: { label: 'nada feito' },
  failed: { label: 'falhou', tone: 'live' }
}

/** A última execução que trabalhou (o dia "pulado" não diz nada). */
const work = (job: Job) => job.lastWork ?? job.lastRun

/** Situação da rotina como a linha conta: falhou, rodou com erros ou sem rodar. */
function jobKind(job: Job): 'bad' | 'errors' | 'stale' | 'ok' {
  if (job.state === 'bad') return 'bad'
  if (job.state === 'warn')
    return work(job)?.outcome === 'errors' ? 'errors' : 'stale'
  return 'ok'
}

/** As barrinhas: a mais velha à esquerda, vazio onde ainda não houve execução. */
function RunBars({ runs }: { runs: Run[] }) {
  const slots = Array.from(
    { length: 14 },
    (_, i) => runs[13 - i]?.outcome ?? null
  )
  return (
    <span
      className="hd-bs-bars"
      role="img"
      aria-label={`Últimas ${runs.length} execuções: ${
        runs.filter((r) => r.outcome === 'failed').length
      } falharam, ${runs.filter((r) => r.outcome === 'errors').length} com erros`}
    >
      {slots.map((outcome, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: posição fixa
          key={i}
          data-o={outcome ?? 'none'}
        />
      ))}
    </span>
  )
}

/** O que dizer em cima da ficha quando a rotina pede atenção. */
function explain(job: Job): { title: string; text: string } | null {
  const kind = jobKind(job)
  const run = work(job)
  if (kind === 'ok' || !run) {
    if (kind === 'stale' && !run)
      return {
        title: 'Nunca rodou',
        text: 'Nenhuma execução registrada. O cron devia rodar todo dia 01:00.'
      }
    return null
  }
  const day = shortDay(run.startedAt)
  if (kind === 'bad')
    return {
      title: 'Falhou na última passada',
      text: `${day}: ${run.error ?? 'erro sem mensagem'}`
    }
  if (kind === 'stale')
    return {
      title: `Sem rodar há ${ago(job.lastRun?.startedAt ?? run.startedAt)}`,
      text: 'O cron devia rodar todo dia 01:00. Veja o log do Worker.'
    }
  const r = resultOf(run)
  const searches = num(r.searches) ?? 0
  if (searches > 0 && num(r.extractions) === 0) {
    const pages = num(r.pages) ?? 0
    const games = num(r.games) ?? 0
    return {
      title: 'Rodou, mas não leu nenhuma página',
      text: `${day}: ${pages} páginas baixadas, 0 lidas pelo modelo.${
        r.mode === 'catalog' && games
          ? ` Os ${games} jogos vieram só do football-data, sem canal.`
          : ''
      }`
    }
  }
  const count = num(r.errorCount) ?? r.errors?.length ?? 0
  return {
    title: 'Rodou com erros',
    text: `${day}: ${count} ${count === 1 ? 'erro anotado' : 'erros anotados'} no caminho. A rotina seguiu sem parar.`
  }
}

/** Erros iguais juntos, com quantas vezes; o que passou dos 5 guardados vira "e mais N". */
function errorLines(job: Job) {
  const run = work(job)
  if (!run) return null
  if (!run.ok) return run.error ? [run.error] : null
  const r = resultOf(run)
  if (!r.errors?.length) return null
  const counts = new Map<string, number>()
  for (const e of r.errors) counts.set(e, (counts.get(e) ?? 0) + 1)
  const lines = [...counts].map(([e, n]) => (n > 1 ? `${e}  ×${n}` : e))
  const extra = (num(r.errorCount) ?? r.errors.length) - r.errors.length
  if (extra > 0) lines.push(`(e mais ${extra})`)
  return lines
}

function runLine(job: Job, run: Run) {
  if (!run.ok) return run.error ?? 'erro'
  const r = resultOf(run)
  if (r.skipped) return r.skipped
  return JOBS[job.job].line?.(r) ?? 'rodou'
}

function nextIn(next: Date | string, now = Date.now()) {
  const hours = Math.round((new Date(next).getTime() - now) / 3_600_000)
  return hours < 1 ? 'próxima em menos de 1 h' : `próxima em ${hours} h`
}

type Row = {
  key: string
  title: string
  sub: string
  tone: 'ok' | 'live' | 'sand' | 'idle'
  end: ReactNode
  endTone?: 'live' | 'sand'
}

function Section({
  title,
  meta,
  children
}: {
  title: string
  meta?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="hd-bs-sec" aria-label={title}>
      <div className="hd-section-hd">
        <h2>{title}</h2>
        {meta ? <span className="meta">{meta}</span> : null}
      </div>
      <div className="hd-list">{children}</div>
    </section>
  )
}

function JobRow({
  job,
  selected,
  onPick
}: {
  job: Job
  selected: boolean
  onPick: () => void
}) {
  const kind = jobKind(job)
  const meta = JOBS[job.job]
  const run = work(job)
  const when = job.lastRun ? `há ${ago(job.lastRun.startedAt)}` : 'nunca rodou'
  const end =
    kind === 'bad'
      ? `falhou há ${ago(run?.startedAt ?? new Date())}`
      : kind === 'errors'
        ? 'rodou com erros'
        : kind === 'stale'
          ? job.lastRun
            ? `sem rodar ${when}`
            : 'nunca rodou'
          : [when, meta.tally?.(resultOf(run))].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      className="hd-bs-row is-job"
      aria-current={selected ? 'true' : undefined}
      onClick={onPick}
    >
      <span
        className="hd-bs-dot"
        data-tone={kind === 'bad' ? 'live' : kind === 'ok' ? 'ok' : 'sand'}
      />
      <span className="hd-bs-txt">
        <b>{meta.title}</b>
        <small className="sub">{meta.sub}</small>
      </span>
      <RunBars runs={job.recent} />
      <span
        className="hd-bs-end"
        data-tone={kind === 'bad' ? 'live' : kind === 'ok' ? undefined : 'sand'}
      >
        {end}
      </span>
    </button>
  )
}

function StaticRow({ row }: { row: Row }) {
  return (
    <div className="hd-bs-row">
      <span className="hd-bs-dot" data-tone={row.tone} />
      <span className="hd-bs-txt">
        <b>{row.title}</b>
        <small className="sub">{row.sub}</small>
      </span>
      <span className="hd-bs-end" data-tone={row.endTone}>
        {row.end}
      </span>
    </div>
  )
}

/** Banco, mapa, migrations e deploy, medidos agora. */
function liveRows(status: Status): Row[] {
  const { database, tiles, migrations, deploy } = status
  return [
    {
      key: 'database',
      title: 'Banco',
      sub: 'Neon pelo Hyperdrive',
      tone: database.state === 'ok' ? 'ok' : 'live',
      end: 'latencyMs' in database ? `${database.latencyMs} ms` : 'falhou',
      endTone: 'error' in database ? 'live' : undefined
    },
    {
      key: 'tiles',
      title: 'Mapa',
      sub: 'tiles.onside.sh',
      tone: tiles.state === 'ok' ? 'ok' : 'live',
      end:
        'error' in tiles
          ? 'falhou'
          : tiles.state === 'ok'
            ? `${tiles.latencyMs} ms`
            : `HTTP ${tiles.status}`,
      endTone: tiles.state === 'ok' ? undefined : 'live'
    },
    {
      key: 'migrations',
      title: 'Migrations',
      sub:
        'applied' in migrations
          ? `banco em ${migrations.appliedTag?.slice(0, 4) ?? '—'}, código em ${migrations.lastFile?.slice(0, 4) ?? '—'}`
          : 'drizzle.__drizzle_migrations',
      tone: migrations.state === 'ok' ? 'ok' : 'live',
      end:
        'applied' in migrations
          ? migrations.state === 'ok'
            ? 'em dia'
            : `faltam ${migrations.files - migrations.applied}`
          : 'falhou',
      endTone: migrations.state === 'ok' ? undefined : 'live'
    },
    {
      key: 'deploy',
      title: 'Deploy',
      sub: deploy
        ? `versão ${deploy.id.slice(0, 8)}${deploy.tag ? ` · commit ${deploy.tag.slice(0, 7)}` : ''}`
        : 'versão local',
      tone: deploy ? 'ok' : 'idle',
      end: deploy ? formatDateTime(deploy.timestamp) : 'local'
    }
  ]
}

const VENDORS = [
  {
    title: 'Webhook do Stripe',
    sub: 'Pagamentos, cancelamentos e atrasos',
    label: 'Abrir no Stripe',
    url: 'https://dashboard.stripe.com/webhooks'
  },
  {
    title: 'E-mail',
    sub: 'MillionSend',
    label: 'Abrir',
    url: 'https://app.millionsend.com/emails'
  }
] as const

const SENTRY_URL =
  'https://onside.sentry.io/issues/?query=is%3Aunresolved&environment=production&statsPeriod=24h'

/** Os erros sem resolver do site e do app nas últimas 24 h, lidos do Sentry. */
function Erros() {
  const trpc = useTRPC()
  const { data, isError, isPending } = useQuery({
    ...trpc.bastidores.errors.queryOptions(),
    staleTime: 60_000,
    meta: { errorToast: false }
  })
  const vazio = isPending
    ? 'Lendo do Sentry…'
    : isError
      ? 'Não deu para ler o Sentry agora'
      : !data
        ? 'Leitura desligada: falta o SENTRY_API_TOKEN'
        : data.issues.length === 0
          ? 'Nenhum erro sem resolver'
          : null
  return (
    <Section
      title="Erros"
      meta={data?.total ? `${data.total} em 24 h` : 'últimas 24 h'}
    >
      {data?.issues.map((erro) => (
        <a
          key={erro.id}
          className="hd-bs-row is-link"
          href={erro.url}
          target="_blank"
          rel="noreferrer"
        >
          <span className="hd-bs-dot" data-tone="live" />
          <span className="hd-bs-txt">
            <b>{erro.title}</b>
            <small className="sub">{erro.where}</small>
          </span>
          <span className="hd-bs-end">
            {erro.count}× · há {ago(erro.lastSeen)}
            <Icon name="external" size={13} />
          </span>
        </a>
      ))}
      <a
        className="hd-bs-row is-link"
        href={SENTRY_URL}
        target="_blank"
        rel="noreferrer"
      >
        <span
          className="hd-bs-dot"
          data-tone={isError ? 'sand' : data && vazio ? 'ok' : 'idle'}
        />
        <span className="hd-bs-txt">
          <b>{vazio ?? 'Todos os erros'}</b>
          <small className="sub">Site, servidor e app, no Sentry</small>
        </span>
        <span className="hd-bs-end">
          Abrir
          <Icon name="external" size={13} />
        </span>
      </a>
    </Section>
  )
}

function Ficha({
  job,
  running,
  onRun
}: {
  job: Job
  running: boolean
  onRun: () => void
}) {
  const meta = JOBS[job.job]
  const run = work(job)
  const alert = explain(job)
  const errors = errorLines(job)
  const runButton = (block: boolean) => (
    <button
      type="button"
      className={`hd-btn hd-btn-ink${block ? ' is-lg is-block' : ''}`}
      disabled={running}
      onClick={onRun}
    >
      {running ? 'Rodando…' : 'Rodar agora'}
    </button>
  )
  return (
    <>
      <div className="hd-bs-ficha-hd">
        <h2 id="bs-ficha">{meta.title}</h2>
        <span className="hd-bs-run-top">{runButton(false)}</span>
      </div>
      <p className="hd-bs-about">{meta.about}</p>

      {alert ? (
        <div
          className="hd-bs-alert"
          data-tone={jobKind(job) === 'bad' ? 'live' : 'sand'}
          role="status"
        >
          <b>{alert.title}</b>
          <p>{alert.text}</p>
        </div>
      ) : null}

      <dl className="hd-bs-stats">
        <div>
          <dt>Última</dt>
          <dd>{job.lastRun ? shortDay(job.lastRun.startedAt) : '—'}</dd>
        </div>
        {meta.stats(resultOf(run?.ok ? run : null)).map((s) => (
          <div key={s.k}>
            <dt>{s.k}</dt>
            <dd>{s.v}</dd>
          </div>
        ))}
      </dl>

      {errors ? (
        <div className="hd-bs-block">
          <h3>Erros da última passada</h3>
          <pre className="hd-bs-errors">{errors.join('\n')}</pre>
        </div>
      ) : null}

      <div className="hd-bs-block">
        <h3>Últimas execuções</h3>
        {job.recent.length ? (
          <ul className="hd-bs-runs">
            {job.recent.slice(0, 5).map((r) => (
              <li key={r.id}>
                <span className="day">{shortDay(r.startedAt)}</span>
                <span className="what">
                  {runLine(job, r)}
                  {r.trigger === 'houdini' ? ' · Houdini' : ''}
                </span>
                <span className="out" data-tone={OUTCOME[r.outcome].tone}>
                  {OUTCOME[r.outcome].label}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hd-small">Nenhuma execução registrada.</p>
        )}
      </div>

      <p className="hd-bs-foot">
        {job.job === 'weekly_games' ? (
          <>
            <Link to="/houdini/jogos-da-semana">Abrir Jogos da semana</Link>
            {' · '}
          </>
        ) : null}
        “Rodar agora” faz o mesmo que o cron e fica no Grimório.
      </p>
      <span className="hd-bs-run-bottom">{runButton(true)}</span>
    </>
  )
}

function BastidoresPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const navigate = Route.useNavigate()
  const { rotina } = Route.useSearch()

  const status = useQuery({
    ...trpc.bastidores.status.queryOptions(),
    staleTime: 30_000,
    meta: { errorToast: false }
  })

  const run = useMutation(
    trpc.bastidores.run.mutationOptions({
      onSuccess: (data) =>
        toast.success(
          data.queued
            ? 'Na fila. Leva uns minutos, o resultado aparece aqui.'
            : 'Rodou. O resultado está na ficha.'
        ),
      // A falha também fica registrada: a ficha passa a mostrar o erro.
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'A rotina falhou.')),
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.bastidores.status.queryKey()
        })
    })
  )

  const data = status.data
  const jobs = data
    ? JOB_NAMES.flatMap((name) => data.jobs.filter((j) => j.job === name))
    : []
  const attention = jobs.filter((j) => j.state !== 'ok')
  const quiet = jobs.filter((j) => j.state === 'ok')
  const live = data ? liveRows(data) : []
  const liveBad = live.filter((r) => r.tone === 'live')
  const selected =
    jobs.find((j) => j.job === rotina) ?? attention[0] ?? jobs[0] ?? null

  const pick = (job: JobName) =>
    navigate({ search: { rotina: job }, replace: true, resetScroll: false })

  const bad = jobs.filter((j) => jobKind(j) === 'bad').length + liveBad.length
  const errors = jobs.filter((j) => jobKind(j) === 'errors').length
  const stale = jobs.filter((j) => jobKind(j) === 'stale').length
  const ok =
    jobs.filter((j) => j.state === 'ok').length +
    live.filter((r) => r.tone === 'ok').length

  const summary = data ? (
    <>
      O que roda sem ninguém ver.{' '}
      {[
        bad ? (
          <b key="bad" className="hd-bs-c" data-tone="live">
            {bad} {bad === 1 ? 'falhou' : 'falharam'}
          </b>
        ) : null,
        errors ? (
          <b key="err" className="hd-bs-c" data-tone="sand">
            {errors} rodou com erros
          </b>
        ) : null,
        stale ? (
          <b key="stale" className="hd-bs-c" data-tone="sand">
            {stale} sem rodar
          </b>
        ) : null,
        <span key="ok">{ok} em ordem</span>
      ]
        .filter(Boolean)
        .flatMap((node, i) => (i ? [', ', node] : [node]))}
      .
    </>
  ) : (
    'O que roda sem ninguém ver.'
  )

  return (
    <div className="hd-page hd-bs-page" data-open={rotina ? '' : undefined}>
      <PageHead title="Bastidores" summary={summary} />

      {status.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(
              status.error,
              'Não foi possível ler os bastidores.'
            )}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void status.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !data ? (
        <div className="hd-bs">
          <div className="hd-bs-main">
            <div className="hd-skeleton" style={{ height: 120 }} />
            <div className="hd-skeleton" style={{ height: 240 }} />
            <div className="hd-skeleton" style={{ height: 240 }} />
          </div>
          <div className="hd-bs-ficha hd-skeleton" style={{ height: 480 }} />
        </div>
      ) : (
        <div className="hd-bs" data-open={rotina ? '' : undefined}>
          <div className="hd-bs-main">
            {attention.length || liveBad.length ? (
              <Section
                title="Pede atenção"
                meta={attention.length + liveBad.length}
              >
                {attention.map((job) => (
                  <JobRow
                    key={job.job}
                    job={job}
                    selected={selected?.job === job.job}
                    onPick={() => pick(job.job)}
                  />
                ))}
                {liveBad.map((row) => (
                  <StaticRow key={row.key} row={row} />
                ))}
              </Section>
            ) : null}

            {quiet.length ? (
              <Section
                title="Rotinas da madrugada"
                meta={`todo dia 01:00 · ${nextIn(quiet[0]?.nextRunAt ?? new Date())}`}
              >
                {quiet.map((job) => (
                  <JobRow
                    key={job.job}
                    job={job}
                    selected={selected?.job === job.job}
                    onPick={() => pick(job.job)}
                  />
                ))}
              </Section>
            ) : null}

            <Erros />

            <Section title="No ar" meta="medido agora">
              {live
                .filter((r) => r.tone !== 'live')
                .map((row) => (
                  <StaticRow key={row.key} row={row} />
                ))}
            </Section>

            <Section
              title="Nos fornecedores"
              meta="o Houdini não mede, só abre"
            >
              {VENDORS.map((v) => (
                <a
                  key={v.title}
                  className="hd-bs-row is-link"
                  href={v.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span className="hd-bs-dot" data-tone="idle" />
                  <span className="hd-bs-txt">
                    <b>{v.title}</b>
                    <small className="sub">{v.sub}</small>
                  </span>
                  <span className="hd-bs-end">
                    {v.label}
                    <Icon name="external" size={13} />
                  </span>
                </a>
              ))}
            </Section>
          </div>

          {selected ? (
            <aside className="hd-bs-ficha" aria-labelledby="bs-ficha">
              <button
                type="button"
                className="hd-bs-back"
                onClick={() =>
                  navigate({ search: {}, replace: true, resetScroll: false })
                }
              >
                <Icon name="prev" size={16} />
                Bastidores
              </button>
              <Ficha
                job={selected}
                running={run.isPending && run.variables?.job === selected.job}
                onRun={() => run.mutate({ job: selected.job })}
              />
            </aside>
          ) : null}
        </div>
      )}
    </div>
  )
}
