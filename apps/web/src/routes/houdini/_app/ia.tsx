import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { BRASILIA_TIME_ZONE } from '@findsports_oficial/db/event-window'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'

import { BarChart } from '@/components/houdini/charts'
import { Confirm } from '@/components/houdini/confirm'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

const DEFAULT_PERIOD = '30d'

const TABS = [
  { value: 'visao', label: 'Visão' },
  { value: 'chat', label: 'Chat' },
  { value: 'recomendador', label: 'Recomendador' },
  { value: 'limites', label: 'Limites' },
  { value: 'registro', label: 'Registro' }
] as const
type Tab = (typeof TABS)[number]['value']

export const Route = createFileRoute('/houdini/_app/ia')({
  head: () => ({ meta: [{ title: 'IA · Houdini' }] }),
  // `?aba=chat`: a aba aberta fica no endereço (voltar e link funcionam).
  validateSearch: (search: Record<string, unknown>): { aba?: Tab } =>
    TABS.some((t) => t.value === search.aba) ? { aba: search.aba as Tab } : {},
  // Passar o mouse no trilho já busca a Visão (o pedido sai do navegador:
  // no servidor o tRPC não tem a sessão).
  loader: ({ context }) => {
    if (typeof window === 'undefined') return
    void context.queryClient.prefetchQuery({
      ...context.trpc.houdini.ia.overview.queryOptions({
        period: DEFAULT_PERIOD
      }),
      staleTime: 30_000
    })
  },
  component: IaPage
})

type Outputs = inferRouterOutputs<AppRouter>
type Overview = Outputs['houdini']['ia']['overview']
type ChatArm = Overview['chat']['arms'][number]
type RecArm = Overview['recommender']['arms'][number]
type Stop = Overview['recommender']['stops'][number]
type Limits = Overview['status']['limits']
type Run = Outputs['houdini']['ia']['runs']['rows'][number]
type Override = Outputs['houdini']['ia']['overrides'][number]
type Feature = 'chat' | 'recommender'
type Weights = Record<string, number>

const PERIODS = [
  { value: 'today', label: 'Hoje', phrase: 'Hoje' },
  { value: '7d', label: '7 dias', phrase: '7 dias' },
  { value: '30d', label: '30 dias', phrase: '30 dias' },
  { value: 'month', label: 'Mês', phrase: 'Este mês' }
] as const
type Period = (typeof PERIODS)[number]['value']

/** Os braços de cada teste, com o nome curto da tabela e o longo. */
const ARMS: Record<
  Feature,
  ReadonlyArray<{ key: string; short: string; long: string; model: string }>
> = {
  chat: [
    {
      key: 'a',
      short: 'A · Gemini',
      long: 'A · Gemini 2.5 Flash',
      model: 'Gemini 2.5'
    },
    {
      key: 'b',
      short: 'B · Luna',
      long: 'B · GPT-6 Luna',
      model: 'GPT-6 Luna'
    }
  ],
  // O B (Jev) saiu na fase 2 (WEB-426, dono em 14/11/2026).
  recommender: [
    {
      key: 'a',
      short: 'A · algoritmo',
      long: 'A · só o algoritmo',
      model: '—'
    },
    { key: 'c', short: 'C · Clef', long: 'C · Clef-flash', model: 'Clef-flash' }
  ]
}

const armOf = (feature: Feature, key: string | null) =>
  ARMS[feature].find((a) => a.key === key)

const MODEL_NAMES: Record<string, string> = {
  'google/gemini-2.5-flash': 'Gemini 2.5',
  'openai/gpt-6-luna': 'GPT-6 Luna',
  '@cf/cloudflare/clef-flash': 'Clef-flash',
  control: '—'
}
const modelName = (id: string | null) =>
  id ? (MODEL_NAMES[id] ?? id.split('/').at(-1) ?? id) : '—'

const LIMIT_FIELDS: Array<{
  key: keyof Limits
  label: string
  unit: 'usd' | 'n'
}> = [
  {
    key: 'monthlyBudgetUsd',
    label: 'Teto do mês, todo mundo (US$)',
    unit: 'usd'
  },
  {
    key: 'userMonthlyUsd',
    label: 'Gasto do mês por pessoa (US$)',
    unit: 'usd'
  },
  { key: 'userDailyCalls', label: 'Chamadas por pessoa no dia', unit: 'n' },
  { key: 'chatDailyMessages', label: 'Mensagens do chat no dia', unit: 'n' },
  { key: 'chatMonthlyMessages', label: 'Mensagens do chat no mês', unit: 'n' }
]

const LIMIT_KINDS: Record<
  Overview['status']['limitedToday'][number]['kind'],
  string
> = {
  cost_month: 'gasto do mês',
  chat_month: 'mensagens no mês',
  chat_day: 'mensagens no dia',
  calls_day: 'chamadas no dia'
}

const STATUS: Record<
  Run['status'],
  { label: string; tone: 'stone' | 'sand' | 'live'; text: string }
> = {
  ok: { label: 'ok', tone: 'stone', text: 'respondeu no modelo do braço.' },
  fallback: {
    label: 'desvio',
    tone: 'sand',
    text: 'o modelo do braço falhou e o outro respondeu. Conta no custo dos dois.'
  },
  timeout: {
    label: 'demora',
    tone: 'live',
    text: 'passou do tempo e não respondeu. A pessoa viu a mensagem de erro.'
  },
  error: {
    label: 'erro',
    tone: 'live',
    text: 'o modelo recusou ou caiu, sem desvio possível.'
  },
  stopped: {
    label: 'parada',
    tone: 'sand',
    text: 'a pessoa tocou em parar. Não desconta da cota.'
  },
  running: { label: 'rodando', tone: 'stone', text: 'ainda respondendo.' }
}

const ACTION_NAMES: Record<string, string> = {
  open_bar: 'abriu bar',
  going: 'Vou assistir',
  route: 'rota',
  phone: 'ligou',
  whatsapp: 'WhatsApp',
  call: 'chamou amigo',
  remind: 'lembrete'
}

const TZ = BRASILIA_TIME_ZONE

/* ---------- números ---------- */

/** "2,2 s · 3,5 s" em duas peças que não quebram por dentro: "2,2 s ·" e "3,5 s". */
function pairParts(text: string) {
  const parts = text.split(' · ')
  return parts.map((part, i) => (i < parts.length - 1 ? `${part} ·` : part))
}

function usd(value: number | null) {
  if (value === null) return '—'
  if (value === 0) return 'US$ 0'
  const digits = Number.isInteger(value) ? 0 : value < 0.1 ? 3 : 2
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  })
}

function pct(value: number | null, digits = 0) {
  if (value === null) return '—'
  return value.toLocaleString('pt-BR', {
    style: 'percent',
    maximumFractionDigits: digits
  })
}

const int = (value: number) => value.toLocaleString('pt-BR')

function secs(value: number | null) {
  if (value === null) return '—'
  return `${(value / 1000).toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  })} s`
}

/** "2,1 mi", "340 mil": a mesma unidade nos dois números da linha. */
function tokens(a: number, b: number) {
  const big = Math.max(a, b)
  const [div, suffix] =
    big >= 1e6 ? [1e6, ' mi'] : big >= 1e3 ? [1e3, ' mil'] : [1, '']
  const f = (n: number) =>
    (n / div).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + suffix
  return `${f(a)} · ${f(b)}`
}

/** Tokens do registro: "2,3k". */
const kilo = (n: number) =>
  `${(n / 1000).toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  })}k`

const dayMonth = (value: string | Date) =>
  new Date(value).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: TZ
  })

const clock = (value: string) =>
  new Date(value).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TZ
  })

const sameDay = (a: Date, b: Date) => dayMonth(a) === dayMonth(b)

/** "21:14" hoje, "02/12 21:14" antes. */
const when = (value: string) =>
  sameDay(new Date(value), new Date())
    ? clock(value)
    : `${dayMonth(value)} ${clock(value)}`

const firstName = (name: string | null) =>
  name?.trim().split(/\s+/)[0] ?? 'alguém'

const plural = (n: number, one: string, many: string) =>
  `${int(n)} ${n === 1 ? one : many}`

/* ---------- veredito ---------- */

type Conversion = Overview['chat']['conversion']

/**
 * A frase antes da tabela: "Ainda sem veredito" com o que falta, ou quem está
 * na frente com o intervalo de 95%.
 */
function verdict(
  conversion: Conversion,
  counts: [number, number],
  names: [string, string],
  unit: string,
  minimum: Overview['chat']['minimum'],
  long: boolean
): { lead: string; rest: string } {
  if (!conversion.enough) {
    const [a, b] = counts
    if (!long)
      return {
        lead: 'Ainda sem veredito.',
        rest: `${int(a)} e ${int(b)} ${unit} de ${minimum.conversations} por braço.`
      }
    const lacking = counts.some((n) => n < minimum.conversations)
    return {
      lead: 'Ainda sem veredito.',
      rest: lacking
        ? `A diferença de conversão sai com intervalo de 95% quando cada braço tiver ${minimum.conversations} ${unit}, ${minimum.outcomes} com ação e ${minimum.outcomes} sem. Faltam ${int(Math.max(0, minimum.conversations - a))} e ${int(Math.max(0, minimum.conversations - b))}.`
        : `Falta: ${conversion.missing}.`
    }
  }
  const pts = (n: number) => {
    const v = Math.round(n * 100)
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`
  }
  const diff = Math.round(conversion.diff * 100)
  const range = `Intervalo de 95%: de ${pts(conversion.low)} a ${pts(conversion.high)}.`
  if (diff === 0) return { lead: 'Empate na conversão.', rest: range }
  const winner = diff > 0 ? names[1] : names[0]
  return {
    lead: `${winner} na frente na conversão, ${plural(Math.abs(diff), 'ponto', 'pontos')}.`,
    rest: `${range} ${conversion.significant ? 'A diferença é real.' : 'Ainda pode ser acaso.'}`
  }
}

const excludedNote = (n: number) =>
  n ? ` ${plural(n, 'pessoa', 'pessoas')} fora por exceção.` : ''

function Verdict({
  v,
  note
}: {
  v: { lead: string; rest: string }
  note?: string
}) {
  return (
    <p className="hd-ia-verdict">
      <b>{v.lead}</b> {v.rest}
      {note}
    </p>
  )
}

/* ---------- regra de parada ---------- */

const STOP_LABEL: Record<Stop['key'], string> = {
  fallback: 'Queda para o controle no C',
  pass: 'Passo do C contra o do A',
  budget: 'Teto do mês'
}

/** O número de cada regra, o limite e quanto do limite já foi. */
function stopNumbers(stop: Stop, monthShare: number) {
  if (stop.key === 'budget')
    return { value: pct(monthShare), limit: '100%', fill: monthShare }
  if (stop.value === null)
    return {
      value: 'sem dado',
      limit: stop.key === 'pass' ? '30%' : pct(stop.limit),
      fill: 0
    }
  if (stop.key === 'pass') {
    const over = stop.value - 1
    return {
      value: `${over > 0 ? '+' : over < 0 ? '−' : ''}${pct(Math.abs(over))}`,
      limit: pct(stop.limit - 1),
      fill: Math.max(0, over) / (stop.limit - 1)
    }
  }
  return {
    value: pct(stop.value, 1),
    limit: pct(stop.limit),
    fill: stop.value / stop.limit
  }
}

function stopsVerdict(stops: Stop[]) {
  if (stops.some((s) => s.tripped))
    return {
      lead: 'Regra de parada estourou.',
      rest: 'Desligue o teste.',
      tripped: true
    }
  if (stops.every((s) => s.tripped === null || s.key === 'budget'))
    return {
      lead: 'Regra de parada sem dado ainda.',
      rest: 'Estourou uma, desligue o teste.',
      tripped: false
    }
  return {
    lead: 'Regra de parada em dia.',
    rest: 'Estourou uma, desligue o teste.',
    tripped: false
  }
}

function StopRow({
  stop,
  monthShare,
  bar
}: {
  stop: Stop
  monthShare: number
  bar?: boolean
}) {
  const n = stopNumbers(stop, monthShare)
  const tripped =
    stop.key === 'budget' ? monthShare >= 1 : stop.tripped === true
  return (
    <li className="hd-ia-stop" data-tripped={tripped || undefined}>
      <span className="ico" aria-hidden="true">
        {stop.tripped === null && stop.key !== 'budget' ? (
          <span className="dot" />
        ) : tripped ? (
          <Icon name="warn" size={14} />
        ) : (
          <Icon name="check" size={14} />
        )}
      </span>
      <span className="lbl">{STOP_LABEL[stop.key]}</span>
      <span className="num">
        <b>{n.value}</b> {bar ? 'de' : 'até'} {n.limit}
      </span>
      {bar ? (
        <span className="hd-ia-track" aria-hidden="true">
          <span style={{ width: `${Math.min(1, n.fill) * 100}%` }} />
        </span>
      ) : null}
    </li>
  )
}

/** Símbolo lido pelo leitor de tela como a palavra. */
function Sym({ text, children }: { text: string; children: ReactNode }) {
  return (
    <>
      <span aria-hidden="true">{children}</span>
      <span className="hd-sr">{text}</span>
    </>
  )
}

/* ---------- tabelas dos braços ---------- */

type ArmRow<T> = {
  label: ReactNode
  key: string
  cell: (a: T) => string
  /** Para o fundo verde: o maior ou o menor ganha. */
  rank?: { by: (a: T) => number | null; best: 'high' | 'low' }
}

const share = (n: number, of: number) => (of ? n / of : null)

const CHAT_ROWS: ArmRow<ChatArm>[] = [
  { key: 'people', label: 'Pessoas', cell: (a) => int(a.people) },
  { key: 'messages', label: 'Mensagens', cell: (a) => int(a.messages) },
  {
    key: 'useful',
    label: 'Respostas úteis',
    cell: (a) => pct(a.usefulRate),
    rank: { by: (a) => a.usefulRate, best: 'high' }
  },
  {
    key: 'errors',
    label: 'Erros · demoras',
    cell: (a) =>
      `${pct(share(a.errors, a.messages), 1)} · ${pct(share(a.timeouts, a.messages), 1)}`
  },
  {
    key: 'deviated',
    label: 'Desvio para o outro modelo',
    cell: (a) => pct(a.deviatedRate, 1),
    rank: { by: (a) => a.deviatedRate, best: 'low' }
  },
  {
    key: 'thumbs',
    label: (
      <>
        Polegar <Sym text="para cima">▲</Sym> · <Sym text="para baixo">▼</Sym>
      </>
    ),
    cell: (a) => `${int(a.thumbsUp)} · ${int(a.thumbsDown)}`,
    rank: { by: (a) => a.thumbsUpRate, best: 'high' }
  },
  {
    key: 'conversion',
    label: 'Conversão (ação em 24 h)',
    cell: (a) => pct(a.conversionRate),
    rank: { by: (a) => a.conversionRate, best: 'high' }
  },
  {
    key: 'time',
    label: 'Tempo p50 · p95',
    cell: (a) => `${secs(a.p50Ms)} · ${secs(a.p95Ms)}`,
    rank: { by: (a) => a.p95Ms, best: 'low' }
  },
  {
    key: 'tokens',
    label: 'Tokens entrada · saída',
    cell: (a) => tokens(a.tokensIn, a.tokensOut)
  },
  {
    key: 'cost',
    label: 'Custo',
    cell: (a) => usd(a.costUsd),
    rank: { by: (a) => (a.messages ? a.costUsd : null), best: 'low' }
  },
  {
    key: 'perUseful',
    label: 'Custo por resposta útil',
    cell: (a) => usd(a.costPerUseful),
    rank: { by: (a) => a.costPerUseful, best: 'low' }
  },
  {
    key: 'perConversion',
    label: 'Custo por conversão',
    cell: (a) => usd(a.costPerConversion),
    rank: { by: (a) => a.costPerConversion, best: 'low' }
  }
]

/** No braço A (só o algoritmo) o que é da IA não existe: "—". */
const aiOnly = (a: RecArm, text: string) => (a.variant === 'a' ? '—' : text)

const REC_ROWS: ArmRow<RecArm>[] = [
  { key: 'people', label: 'Pessoas', cell: (a) => int(a.people) },
  { key: 'rounds', label: 'Rodadas', cell: (a) => int(a.rounds) },
  {
    key: 'conversion',
    label: 'Conversão por pessoa (7 dias)',
    cell: (a) => pct(a.conversionRate),
    rank: { by: (a) => a.conversionRate, best: 'high' }
  },
  {
    key: 'pass',
    label: 'Passo (bares mostrados)',
    cell: (a) => pct(a.passRate),
    rank: { by: (a) => a.passRate, best: 'low' }
  },
  {
    key: 'fellBack',
    label: 'Queda para o controle',
    cell: (a) => aiOnly(a, pct(a.fellBackRate, 1))
  },
  {
    key: 'errors',
    label: 'Erros · demoras',
    cell: (a) =>
      aiOnly(
        a,
        `${pct(share(a.errors, a.rounds), 1)} · ${pct(share(a.timeouts, a.rounds), 1)}`
      )
  },
  {
    key: 'time',
    label: 'Tempo da IA p50 · p95',
    cell: (a) => aiOnly(a, `${secs(a.p50Ms)} · ${secs(a.p95Ms)}`)
  },
  { key: 'cost', label: 'Custo', cell: (a) => usd(a.costUsd) },
  {
    key: 'per1000',
    label: 'Custo por mil rodadas',
    cell: (a) => usd(a.costPer1000Rounds ?? 0)
  },
  {
    key: 'perConversion',
    label: 'Custo por conversão',
    cell: (a) => usd(a.costPerConversion ?? 0)
  }
]

/** O braço com o fundo verde na linha, se os dois têm número e diferem. */
function bestOf<T>(row: ArmRow<T>, arms: T[]) {
  if (!row.rank) return -1
  const values = arms.map(row.rank.by)
  if (values.some((v) => v === null)) return -1
  const [a, b] = values as [number, number]
  if (a === b) return -1
  const highWins = row.rank.best === 'high'
  return a > b === highWins ? 0 : 1
}

function ArmsTable<T>({
  caption,
  heads,
  arms,
  rows,
  compact
}: {
  caption: string
  heads: string[]
  arms: T[]
  rows: ArmRow<T>[]
  compact?: boolean
}) {
  return (
    <table className={compact ? 'hd-ia-arms is-compact' : 'hd-ia-arms'}>
      <caption className="hd-sr">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="hd-sr">Métrica</span>
          </th>
          {heads.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const best = compact ? -1 : bestOf(row, arms)
          return (
            <tr key={row.key} data-row={row.key}>
              <th scope="row">{row.label}</th>
              {arms.map((a, i) => (
                <td key={heads[i]}>
                  <span data-best={i === best || undefined}>
                    {pairParts(row.cell(a)).map((part) => (
                      <span key={part}>{part}</span>
                    ))}
                  </span>
                </td>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/* ---------- página ---------- */

function IaPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD)
  const navigate = Route.useNavigate()
  const tab = Route.useSearch().aba ?? 'visao'
  const setTab = (next: Tab) =>
    void navigate({
      search: next === 'visao' ? {} : { aba: next },
      replace: true,
      resetScroll: false
    })
  const [weightsFor, setWeightsFor] = useState<Feature | null>(null)
  const [overrideFor, setOverrideFor] = useState<OverridePreset | null>(null)
  const quiet = { meta: { errorToast: false } } as const

  const overview = useQuery({
    ...trpc.houdini.ia.overview.queryOptions({ period }),
    placeholderData: keepPreviousData,
    ...quiet
  })
  // A configuração vem do `appConfig.list`, sem cache: a tela mostra o que
  // está gravado, como os Feitiços.
  const config = useQuery({ ...trpc.appConfig.list.queryOptions(), ...quiet })
  const spell = (key: string) => config.data?.find((s) => s.key === key)

  const set = useMutation(
    trpc.appConfig.set.mutationOptions({
      onSuccess: async (r) => {
        toast.success(`${r.key} lançado.`)
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: trpc.appConfig.list.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.houdini.ia.pathKey()
          })
        ])
      },
      onError: (error) =>
        toast.error(
          error.data?.code === 'BAD_REQUEST'
            ? `Valor recusado: ${error.message}`
            : getUserFacingMessage(error, 'Não foi possível mudar.')
        )
    })
  )
  // Sem prazo: o que muda aqui fica até alguém mudar de novo.
  const cast =
    (
      key:
        | 'ai.enabled'
        | 'ai.recommender_enabled'
        | 'ai.variant_weights'
        | 'ai.limits'
    ) =>
    (value: unknown) =>
      set.mutateAsync({ key, value, expiresInMinutes: null }).then(
        () => true,
        () => false
      )

  const o = overview.data
  const weightsSpell = spell('ai.variant_weights')
  const weights =
    (weightsSpell?.valor as
      | { chat: Weights; recommender: Weights }
      | undefined) ??
    (o
      ? {
          chat: Object.fromEntries(
            o.chat.arms.map((a) => [a.variant, a.weight])
          ),
          recommender: {
            b: 0,
            ...Object.fromEntries(
              o.recommender.arms.map((a) => [a.variant, a.weight])
            )
          }
        }
      : undefined)
  const enabledSpell = spell('ai.enabled')
  const recSpell = spell('ai.recommender_enabled')
  const aiOn = enabledSpell ? enabledSpell.valor === true : o?.status.enabled
  const recOn = recSpell ? recSpell.valor === true : o?.recommender.enabled
  const phrase = PERIODS.find((p) => p.value === period)?.phrase ?? ''
  const label = PERIODS.find((p) => p.value === period)?.label ?? ''

  const switches = {
    ai: (
      <Switch
        name="A IA"
        on={aiOn ?? false}
        onLabel="Ligada"
        offLabel="Desligada"
        askOn="Ligar a IA? Cada mensagem chama o modelo e gasta crédito, até o teto do mês."
        askOff='Desligar a IA? O chat do app passa a dizer "indisponível", o recomendador volta todo ao A e a busca normal segue. Vale em até 1 minuto.'
        confirmOn="Ligar a IA"
        confirmOff="Desligar a IA"
        busy={set.isPending || !config.data}
        onChange={cast('ai.enabled')}
      />
    ),
    rec: (
      <Switch
        name="O teste"
        on={recOn ?? false}
        onLabel="Ligado"
        offLabel="Desligado"
        askOn="Ligar o teste do recomendador? Quem cair no C passa a ter a rodada do dia ordenada com o Clef-flash (uma chamada por pessoa por dia), dentro do teto do mês."
        askOff="Desligar o teste do recomendador? As rodadas novas voltam todas ao A, só o algoritmo. Vale em até 1 minuto."
        confirmOn="Ligar o teste"
        confirmOff="Desligar o teste"
        busy={set.isPending || !config.data}
        onChange={cast('ai.recommender_enabled')}
      />
    )
  }

  return (
    <div className="hd-page hd-ia">
      <PageHead
        title="IA"
        summary="Quanto a IA gasta, quanto rende e os limites. Das chamadas, só os números; o texto da conversa fica 30 dias só para contas de teste."
        actions={
          <fieldset className="hd-seg" aria-label="Período">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                type="button"
                aria-pressed={period === p.value}
                onClick={() => setPeriod(p.value)}
              >
                {p.label}
              </button>
            ))}
          </fieldset>
        }
      />

      <div
        className="hd-tabs hd-ia-tabs"
        role="tablist"
        aria-label="Partes da IA"
      >
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            id={`ia-tab-${t.value}`}
            aria-selected={tab === t.value}
            aria-controls="ia-panel"
            onClick={() => setTab(t.value)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div
        id="ia-panel"
        role="tabpanel"
        aria-labelledby={`ia-tab-${tab}`}
        aria-busy={overview.isFetching || undefined}
        className="hd-ia-panel"
      >
        {tab === 'registro' ? (
          <Registro
            period={period}
            periodLabel={label}
            onOverride={setOverrideFor}
          />
        ) : overview.isError ? (
          <div className="hd-card" role="alert">
            <p className="hd-small" style={{ margin: 0 }}>
              {getUserFacingMessage(
                overview.error,
                'Não foi possível ler os números da IA.'
              )}
            </p>
            <div>
              <button
                type="button"
                className="hd-btn is-sm"
                onClick={() => void overview.refetch()}
              >
                Tentar de novo
              </button>
            </div>
          </div>
        ) : !o ? (
          <div className="hd-ia-skel">
            <div className="hd-skeleton" style={{ height: 268 }} />
            <div className="hd-skeleton" style={{ height: 268 }} />
            <div className="hd-skeleton" style={{ height: 340 }} />
            <div className="hd-skeleton" style={{ height: 340 }} />
          </div>
        ) : tab === 'visao' ? (
          <Visao
            o={o}
            phrase={phrase}
            aiSwitch={switches.ai}
            recSwitch={switches.rec}
            weights={weights}
            onTab={setTab}
            onWeights={setWeightsFor}
          />
        ) : tab === 'chat' ? (
          <ChatTab
            o={o}
            label={label}
            weights={weights}
            onWeights={setWeightsFor}
          />
        ) : tab === 'recomendador' ? (
          <RecTab
            o={o}
            label={label}
            recSwitch={switches.rec}
            weights={weights}
            onWeights={setWeightsFor}
          />
        ) : (
          <LimitesTab
            o={o}
            limits={
              (spell('ai.limits')?.valor as Limits | undefined) ??
              o.status.limits
            }
            busy={set.isPending || !config.data}
            onSave={cast('ai.limits')}
          />
        )}
      </div>

      {weightsFor && weights ? (
        <WeightsDialog
          feature={weightsFor}
          value={weights[weightsFor] ?? {}}
          busy={set.isPending}
          onClose={() => setWeightsFor(null)}
          onSave={(next) =>
            cast('ai.variant_weights')({
              ...weights,
              [weightsFor]:
                weightsFor === 'recommender' ? { ...next, b: 0 } : next
            }).then((ok) => {
              if (ok) setWeightsFor(null)
            })
          }
        />
      ) : null}
      {overrideFor ? (
        <OverrideDialog
          preset={overrideFor}
          onClose={() => setOverrideFor(null)}
        />
      ) : null}
    </div>
  )
}

/* ---------- interruptor ---------- */

function Switch({
  name,
  on,
  onLabel,
  offLabel,
  askOn,
  askOff,
  confirmOn,
  confirmOff,
  busy,
  onChange
}: {
  name: string
  on: boolean
  onLabel: string
  offLabel: string
  askOn: string
  askOff: string
  confirmOn: string
  confirmOff: string
  busy: boolean
  onChange: (value: boolean) => Promise<boolean>
}) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <span className="hd-ia-switch">
        <b>{on ? onLabel : offLabel}</b>
        <button
          type="button"
          role="switch"
          className="hd-switch"
          aria-checked={on}
          aria-label={`${name} ${onLabel.toLowerCase()}`}
          disabled={busy || asking}
          onClick={() => setAsking(true)}
        />
      </span>
      {asking ? (
        <div className="hd-ia-confirm">
          <Confirm
            text={on ? askOff : askOn}
            confirmLabel={on ? confirmOff : confirmOn}
            busy={busy}
            onCancel={() => setAsking(false)}
            onConfirm={() =>
              void onChange(!on).then((ok) => ok && setAsking(false))
            }
          />
        </div>
      ) : null}
    </>
  )
}

/* ---------- Visão ---------- */

function monthName(now = new Date()) {
  const m = now.toLocaleDateString('pt-BR', { month: 'long', timeZone: TZ })
  return m.charAt(0).toUpperCase() + m.slice(1)
}

const axisUsd = (n: number) =>
  n.toLocaleString('pt-BR', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2
  })

function Visao({
  o,
  phrase,
  aiSwitch,
  recSwitch,
  weights,
  onTab,
  onWeights
}: {
  o: Overview
  phrase: string
  aiSwitch: ReactNode
  recSwitch: ReactNode
  weights: { chat: Weights; recommender: Weights } | undefined
  onTab: (tab: Tab) => void
  onWeights: (feature: Feature) => void
}) {
  const total = o.status.daily.reduce((sum, d) => sum + d.costUsd, 0)
  const month = o.status.month
  const [chatA, chatB] = o.chat.arms as [ChatArm, ChatArm]
  const [recA, recC] = o.recommender.arms as [RecArm, RecArm]
  const stops = stopsVerdict(o.recommender.stops)
  const limited = o.status.limitedToday.length
  return (
    <div className="hd-ia-visao">
      <section className="hd-card hd-ia-spend" aria-labelledby="ia-spend-h">
        <div className="hd-ia-card-hd">
          <div>
            <h2 id="ia-spend-h" className="hd-ia-title">
              Gasto por dia
            </h2>
            <p className="hd-ia-sub">{phrase}, chat e recomendador somados.</p>
          </div>
          <span className="hd-ia-big">{usd(total)}</span>
        </div>
        {total > 0 ? (
          <BarChart
            points={o.status.daily.map((d) => ({ day: d.day, n: d.costUsd }))}
            unit=""
            label="Gasto por dia em dólares"
            height={130}
            format={axisUsd}
            tip={usd}
          />
        ) : (
          <p className="hd-small hd-ia-empty">Nenhum gasto no período.</p>
        )}
      </section>

      <section className="hd-card hd-ia-status" aria-label="Situação da IA">
        <div className="hd-ia-row is-head">
          <div>
            <h2 className="hd-ia-title">A IA</h2>
            <p className="hd-ia-sub">
              {o.status.gatewayId
                ? `Gateway ${o.status.gatewayId}`
                : 'Sem Gateway: nada é chamado'}
            </p>
          </div>
          {aiSwitch}
        </div>
        <div className="hd-ia-row is-month">
          <div className="hd-ia-month">
            <span>{monthName()}</span>
            <span className="num">
              <b>{usd(month.spentUsd)}</b> de {usd(month.budgetUsd)}
            </span>
          </div>
          <span
            className="hd-ia-track"
            data-tone={month.blocked ? 'live' : undefined}
            role="img"
            aria-label={`${pct(month.share)} do teto do mês`}
          >
            <span style={{ width: `${Math.min(1, month.share) * 100}%` }} />
          </span>
          <p className="hd-small" style={{ margin: 0 }}>
            {month.blocked
              ? 'Teto atingido: a IA está indisponível para todo mundo até o mês virar.'
              : 'O teto do Gateway é à parte: subir um sem o outro não libera nada.'}
          </p>
        </div>
        <div className="hd-ia-row is-hits">
          <span>Chegaram ao limite hoje</span>
          <button
            type="button"
            className="hd-ia-link"
            onClick={() => onTab('limites')}
          >
            {plural(limited, 'pessoa', 'pessoas')}
          </button>
        </div>
      </section>

      <section className="hd-card hd-ia-test" aria-labelledby="ia-chat-h">
        <div className="hd-ia-card-hd">
          <h2 id="ia-chat-h" className="hd-ia-title">
            Teste do chat
          </h2>
          <button
            type="button"
            className="hd-ia-link"
            onClick={() => onTab('chat')}
          >
            Abrir
          </button>
        </div>
        <Verdict
          v={verdict(
            o.chat.conversion,
            [chatA.conversations, chatB.conversations],
            ['A', 'B'],
            'conversas',
            o.chat.minimum,
            false
          )}
          note={excludedNote(o.chat.excluded)}
        />
        <ArmsTable
          caption="Teste do chat, resumo"
          heads={ARMS.chat.map((a) => a.short)}
          arms={o.chat.arms}
          rows={CHAT_ROWS.filter((r) =>
            ['useful', 'conversion', 'time', 'perUseful'].includes(r.key)
          ).map((r) =>
            r.key === 'time'
              ? {
                  ...r,
                  label: 'Tempo p95',
                  cell: (a: ChatArm) => secs(a.p95Ms)
                }
              : r
          )}
          compact
        />
        <div className="hd-ia-foot is-weights">
          <span className="hd-small">
            Pesos{' '}
            <b className="hd-mono">
              {weights
                ? `${weights.chat.a ?? 0} / ${weights.chat.b ?? 0}`
                : '—'}
            </b>
          </span>
          <button
            type="button"
            className="hd-btn"
            aria-haspopup="dialog"
            disabled={!weights}
            onClick={() => onWeights('chat')}
          >
            Mudar pesos
          </button>
        </div>
      </section>

      <section className="hd-card hd-ia-test" aria-labelledby="ia-rec-h">
        <div className="hd-ia-card-hd">
          <h2 id="ia-rec-h" className="hd-ia-title">
            Teste do recomendador
          </h2>
          {recSwitch}
        </div>
        <p className="hd-ia-verdict" data-tripped={stops.tripped || undefined}>
          <b>{stops.lead}</b> {stops.rest}
        </p>
        <ul className="hd-ia-stops">
          {o.recommender.stops.map((s) => (
            <StopRow key={s.key} stop={s} monthShare={month.share} />
          ))}
        </ul>
        <div className="hd-ia-more">
          <ArmsTable
            caption="Teste do recomendador, resumo"
            heads={ARMS.recommender.map((a) => a.short)}
            arms={[recA, recC]}
            rows={REC_ROWS.filter((r) =>
              ['conversion', 'pass', 'per1000'].includes(r.key)
            ).map((r) =>
              r.key === 'conversion'
                ? { ...r, label: 'Conversão em 7 dias' }
                : r
            )}
            compact
          />
        </div>
      </section>
    </div>
  )
}

/* ---------- Chat ---------- */

function WeightsCard({
  weights,
  feature,
  onWeights,
  note
}: {
  weights: { chat: Weights; recommender: Weights } | undefined
  feature: Feature
  onWeights: (feature: Feature) => void
  note?: boolean
}) {
  const [x, y] = ARMS[feature].map((a) => weights?.[feature]?.[a.key] ?? 0)
  return (
    <section className="hd-card" aria-labelledby={`ia-w-${feature}`}>
      <div className="hd-ia-card-hd">
        <h2 id={`ia-w-${feature}`} className="hd-ia-title">
          Pesos
        </h2>
        <span className="hd-ia-big is-sm">{weights ? `${x} / ${y}` : '—'}</span>
      </div>
      {note ? (
        <p className="hd-ia-sub">
          Quantas pessoas novas caem em cada braço. Quem já caiu continua nele.
        </p>
      ) : null}
      <div>
        <button
          type="button"
          className="hd-btn"
          aria-haspopup="dialog"
          disabled={!weights}
          onClick={() => onWeights(feature)}
        >
          Mudar pesos
        </button>
      </div>
    </section>
  )
}

function ChatTab({
  o,
  label,
  weights,
  onWeights
}: {
  o: Overview
  label: string
  weights: { chat: Weights; recommender: Weights } | undefined
  onWeights: (feature: Feature) => void
}) {
  const [a, b] = o.chat.arms as [ChatArm, ChatArm]
  const min = o.chat.minimum.conversations
  return (
    <div className="hd-ia-split">
      <div className="hd-ia-main">
        <div className="hd-ia-main-hd">
          <h2 className="hd-ia-title">
            {ARMS.chat[0]?.long} × {ARMS.chat[1]?.long}
          </h2>
          <span className="hd-small">{label}</span>
        </div>
        <Verdict
          v={verdict(
            o.chat.conversion,
            [a.conversations, b.conversations],
            ['A', 'B'],
            'conversas',
            o.chat.minimum,
            true
          )}
          note={excludedNote(o.chat.excluded)}
        />
        <ArmsTable
          caption="Teste do chat"
          heads={ARMS.chat.map((x) => x.short)}
          arms={o.chat.arms}
          rows={CHAT_ROWS}
        />
        <p className="hd-small hd-ia-note">
          Fundo verde: o melhor dos dois naquela linha. Não é veredito, só
          leitura rápida.
        </p>
      </div>
      <div className="hd-ia-side">
        <section className="hd-card" aria-labelledby="ia-conv-h">
          <div>
            <h2 id="ia-conv-h" className="hd-ia-title">
              Conversas por braço
            </h2>
            <p className="hd-ia-sub">Meta: {min} em cada para o veredito.</p>
          </div>
          {o.chat.arms.map((arm, i) => (
            <div key={arm.variant} className="hd-ia-goal">
              <span>{ARMS.chat[i]?.short}</span>
              <span className="hd-mono">
                {int(arm.conversations)} / {min}
              </span>
              <span className="hd-ia-track" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.min(1, arm.conversations / min) * 100}%`
                  }}
                />
              </span>
            </div>
          ))}
        </section>
        <WeightsCard
          weights={weights}
          feature="chat"
          onWeights={onWeights}
          note
        />
        <section className="hd-card" aria-labelledby="ia-read-h">
          <h2 id="ia-read-h" className="hd-ia-title">
            Como ler
          </h2>
          <p className="hd-ia-sub">
            Conversa é a sequência da mesma pessoa no mesmo braço sem pausa de
            mais de 30 min. Converte com uma ação (abrir bar, Vou assistir,
            rota, ligar, WhatsApp) em até 24 h da resposta. Quem tem exceção no
            período fica fora da comparação.
          </p>
        </section>
      </div>
    </div>
  )
}

/* ---------- Recomendador ---------- */

function RecTab({
  o,
  label,
  recSwitch,
  weights,
  onWeights
}: {
  o: Overview
  label: string
  recSwitch: ReactNode
  weights: { chat: Weights; recommender: Weights } | undefined
  onWeights: (feature: Feature) => void
}) {
  const [a, c] = o.recommender.arms as [RecArm, RecArm]
  const stops = stopsVerdict(o.recommender.stops)
  return (
    <div className="hd-ia-split">
      <div className="hd-ia-main">
        <div className="hd-ia-main-hd">
          <h2 className="hd-ia-title">
            {ARMS.recommender[0]?.long} × {ARMS.recommender[1]?.long}
          </h2>
          <span className="hd-small">{label} · só o app</span>
        </div>
        {o.recommender.live ? (
          <Verdict
            v={verdict(
              o.recommender.conversion,
              [a.people, c.people],
              ['A', 'C'],
              'pessoas',
              o.chat.minimum,
              true
            )}
            note={excludedNote(o.recommender.excluded)}
          />
        ) : (
          <p className="hd-ia-verdict">
            <b>Sem rodada no teste ainda.</b> Com o teste e a IA ligados, cada
            rodada nova de Bares pra você entra aqui pelo braço sorteado.
          </p>
        )}
        <ArmsTable
          caption="Teste do recomendador"
          heads={ARMS.recommender.map((x) => x.short)}
          arms={[a, c]}
          rows={REC_ROWS}
        />
        <p className="hd-small hd-ia-note">
          Converte: Curti, rota, telefone, WhatsApp, "Vou assistir" num card ou
          visita a um bar da rodada, em 7 dias. Passo: menos é melhor.
        </p>
      </div>
      <div className="hd-ia-side">
        <section className="hd-card" aria-labelledby="ia-rec-test-h">
          <div className="hd-ia-card-hd">
            <h2 id="ia-rec-test-h" className="hd-ia-title">
              O teste
            </h2>
            {recSwitch}
          </div>
          <p className="hd-ia-sub">
            {o.status.enabled
              ? 'Só vale com a IA ligada. Desligado, a rodada sai como sempre e nada vai ao registro.'
              : 'A IA está desligada: mesmo ligado, todo mundo fica no A.'}
          </p>
        </section>
        <section className="hd-card" aria-labelledby="ia-stop-h">
          <div>
            <h2 id="ia-stop-h" className="hd-ia-title">
              Regra de parada
            </h2>
            <p className="hd-ia-sub" data-tripped={stops.tripped || undefined}>
              {stops.tripped
                ? 'Estourou uma: desligue o teste.'
                : 'Estourou uma, desligue o teste.'}
            </p>
          </div>
          <ul className="hd-ia-stops is-bars">
            {o.recommender.stops.map((s) => (
              <StopRow
                key={s.key}
                stop={s}
                monthShare={o.status.month.share}
                bar
              />
            ))}
          </ul>
        </section>
        <WeightsCard
          weights={weights}
          feature="recommender"
          onWeights={onWeights}
        />
      </div>
    </div>
  )
}

/* ---------- Limites ---------- */

function PersonLink({ id, name }: { id: string | null; name: string | null }) {
  if (!id) return <span className="hd-ia-faint">conta apagada</span>
  return (
    <Link
      to="/houdini/pessoas/$userId"
      params={{ userId: id }}
      className="hd-ia-link is-quiet"
    >
      {name || 'sem nome'}
    </Link>
  )
}

function toDraft(limits: Limits) {
  return Object.fromEntries(
    LIMIT_FIELDS.map((f) => [f.key, String(limits[f.key]).replace('.', ',')])
  ) as Record<keyof Limits, string>
}

function LimitesTab({
  o,
  limits,
  busy,
  onSave
}: {
  o: Overview
  limits: Limits
  busy: boolean
  onSave: (next: Limits) => Promise<boolean>
}) {
  const server = JSON.stringify(limits)
  const [draft, setDraft] = useState(() => toDraft(limits))
  const [asking, setAsking] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `server` é o valor serializado
  useEffect(() => {
    setDraft(toDraft(limits))
    setAsking(false)
  }, [server])

  const next = Object.fromEntries(
    LIMIT_FIELDS.map((f) => [f.key, Number(draft[f.key].replace(',', '.'))])
  ) as Limits
  const changes = LIMIT_FIELDS.filter((f) => next[f.key] !== limits[f.key])
  const valid = LIMIT_FIELDS.every((f) => Number.isFinite(next[f.key]))
  const show = (f: (typeof LIMIT_FIELDS)[number], v: number) =>
    f.unit === 'usd' ? usd(v) : int(v)
  const userMax = o.top.limits.userMonthlyUsd

  return (
    <div className="hd-ia-limits">
      <section className="hd-card hd-ia-form" aria-labelledby="ia-lim-h">
        <div>
          <h2 id="ia-lim-h" className="hd-ia-title">
            Limites
          </h2>
          <p className="hd-ia-sub">
            Valem na hora para todo mundo. Cada mudança fica no Grimório.
          </p>
        </div>
        {LIMIT_FIELDS.map((f) => (
          <label key={f.key} className="hd-ia-field">
            {f.label}
            <input
              className="hd-input hd-mono"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              value={draft[f.key]}
              onChange={(event) =>
                setDraft({ ...draft, [f.key]: event.target.value })
              }
            />
          </label>
        ))}
        <p className="hd-small" style={{ margin: 0 }}>
          O teto do Gateway de produção é à parte, no painel da Cloudflare.
        </p>
        {asking ? (
          <Confirm
            text={`Mudar ${changes
              .map(
                (f) =>
                  `${f.label.replace(/ \(US\$\)$/, '').toLowerCase()} de ${show(f, limits[f.key])} para ${show(f, next[f.key])}`
              )
              .join(', ')}? Vale para todo mundo em até 1 minuto.`}
            confirmLabel="Confirmar limites"
            busy={busy}
            onCancel={() => setAsking(false)}
            onConfirm={() => void onSave(next)}
          />
        ) : (
          <div className="hd-ia-form-foot">
            <button
              type="button"
              className="hd-btn hd-btn-ink"
              disabled={busy || !changes.length || !valid}
              onClick={() => setAsking(true)}
            >
              Salvar limites
            </button>
          </div>
        )}
      </section>

      <div className="hd-ia-lists">
        <section aria-labelledby="ia-top-h">
          <h2 id="ia-top-h" className="hd-ia-title hd-ia-list-title">
            Quem mais gasta
          </h2>
          <table className="hd-ia-list">
            <thead>
              <tr>
                <th scope="col">Pessoa</th>
                <th scope="col">Gasto no mês</th>
                <th scope="col">Do limite</th>
              </tr>
            </thead>
            <tbody>
              {o.top.month.length ? (
                o.top.month.map((row) => {
                  const of = userMax ? row.costUsd / userMax : null
                  return (
                    <tr key={row.userId}>
                      <td>
                        <PersonLink id={row.userId} name={row.name} />
                      </td>
                      <td className="hd-mono">{usd(row.costUsd)}</td>
                      <td>
                        {of !== null && of >= 1 ? (
                          <span className="hd-ia-hot">no limite</span>
                        ) : (
                          <span className="hd-mono">{pct(of)}</span>
                        )}
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={3} className="hd-ia-faint">
                    Ninguém chamou a IA neste mês.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="ia-hit-h">
          <h2 id="ia-hit-h" className="hd-ia-title hd-ia-list-title">
            Chegaram ao limite hoje
          </h2>
          <table className="hd-ia-list">
            <thead>
              <tr>
                <th scope="col">Pessoa</th>
                <th scope="col">Limite</th>
                <th scope="col">Quando</th>
              </tr>
            </thead>
            <tbody>
              {o.status.limitedToday.length ? (
                o.status.limitedToday.map((row) => (
                  <tr key={row.userId}>
                    <td>
                      <PersonLink id={row.userId} name={row.name} />
                    </td>
                    <td>{LIMIT_KINDS[row.kind]}</td>
                    <td className="hd-mono">hoje, {clock(row.at)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={3} className="hd-ia-faint">
                    Ninguém chegou a um limite hoje.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  )
}

/* ---------- Registro ---------- */

type LogFilter = 'all' | 'chat' | 'recommender' | 'failed'

const LOG_FILTERS: ReadonlyArray<{ value: LogFilter; label: string }> = [
  { value: 'all', label: 'Tudo' },
  { value: 'chat', label: 'Chat' },
  { value: 'recommender', label: 'Recomendador' },
  { value: 'failed', label: 'Só falhas' }
]

const LOG_LIMIT = 200

function Registro({
  period,
  periodLabel,
  onOverride
}: {
  period: Period
  periodLabel: string
  onOverride: (preset: OverridePreset) => void
}) {
  const trpc = useTRPC()
  const [filter, setFilter] = useState<LogFilter>('all')
  const [person, setPerson] = useState<{ id: string; name: string } | null>(
    null
  )
  const [transcript, setTranscript] = useState<string | null>(null)
  const runs = useQuery({
    ...trpc.houdini.ia.runs.queryOptions({
      period,
      limit: LOG_LIMIT,
      feature:
        filter === 'chat' || filter === 'recommender' ? filter : undefined,
      failed: filter === 'failed' || undefined,
      userId: person?.id
    }),
    placeholderData: keepPreviousData,
    meta: { errorToast: false }
  })

  return (
    <div className="hd-ia-log">
      <div className="hd-ia-log-hd">
        <fieldset className="hd-ia-chips" aria-label="Filtrar chamadas">
          {LOG_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
          {person ? (
            <button
              type="button"
              aria-pressed
              aria-label={`Tirar o filtro de ${person.name}`}
              onClick={() => setPerson(null)}
            >
              Só {person.name} ×
            </button>
          ) : null}
        </fieldset>
        <span className="hd-small">
          Últimas {LOG_LIMIT} chamadas · {periodLabel.toLowerCase()}
        </span>
      </div>

      {runs.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(
              runs.error,
              'Não foi possível ler o registro.'
            )}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void runs.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !runs.data ? (
        <div className="hd-skeleton" style={{ height: 420 }} />
      ) : (
        <div className="hd-ia-scroll">
          <table
            className="hd-ia-runs"
            aria-busy={runs.isFetching || undefined}
          >
            <caption className="hd-sr">Chamadas à IA</caption>
            <thead>
              <tr>
                <th scope="col">Quando</th>
                <th scope="col">Pessoa</th>
                <th scope="col">Função</th>
                <th scope="col">Braço</th>
                <th scope="col">Modelo</th>
                <th scope="col">Situação</th>
                <th scope="col" className="r">
                  Tempo
                </th>
                <th scope="col" className="r">
                  Tokens
                </th>
                <th scope="col" className="r">
                  Custo
                </th>
                <th scope="col">Útil</th>
                <th scope="col">
                  <Sym text="Polegar">▲▼</Sym>
                </th>
                <th scope="col">Ação</th>
                <th scope="col">
                  <span className="hd-sr">Mais</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {runs.data.rows.length ? (
                runs.data.rows.map((r) => (
                  <RunRow
                    key={r.runId}
                    run={r}
                    onOverride={onOverride}
                    onOnly={(id, name) => setPerson({ id, name })}
                    onTranscript={setTranscript}
                  />
                ))
              ) : (
                <tr>
                  <td colSpan={13} className="hd-ia-faint">
                    Nenhuma chamada com esse filtro no período.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="hd-small hd-ia-note">
        Só os números de cada chamada. A conversa inteira fica guardada 30 dias
        só para admin, contas de teste e os e-mails de{' '}
        <code>ai.transcript_emails</code> (⋯ › Ver a conversa).
      </p>
      {transcript ? (
        <Conversa runId={transcript} onClose={() => setTranscript(null)} />
      ) : null}

      <section className="hd-card hd-ia-legend" aria-labelledby="ia-leg-h">
        <h2 id="ia-leg-h" className="hd-ia-title">
          O que cada situação quer dizer
        </h2>
        <dl>
          {(Object.keys(STATUS) as Run['status'][]).map((key) => (
            <div key={key}>
              <dt>
                <span className="hd-pill" data-tone={STATUS[key].tone}>
                  {STATUS[key].label}
                </span>
              </dt>
              <dd>{STATUS[key].text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Excecoes onNew={() => onOverride({})} />
    </div>
  )
}

function RunRow({
  run: r,
  onOverride,
  onOnly,
  onTranscript
}: {
  run: Run
  onOverride: (preset: OverridePreset) => void
  onOnly: (id: string, name: string) => void
  onTranscript: (runId: string) => void
}) {
  const feature: Feature = r.feature
  const called = r.latencyMs > 0
  const model =
    r.servedModel && r.servedModel !== r.assignedModel
      ? modelName(r.servedModel)
      : modelName(r.assignedModel)
  const name = r.userName || 'sem nome'
  return (
    <tr>
      <td className="hd-mono">{when(r.createdAt)}</td>
      <td>
        <PersonLink id={r.userId} name={r.userName} />
      </td>
      <td>{feature === 'chat' ? 'Chat' : 'Recomendador'}</td>
      <td className="hd-mono">{r.variant.toUpperCase()}</td>
      <td>{model}</td>
      <td>
        <span className="hd-pill" data-tone={STATUS[r.status].tone}>
          {STATUS[r.status].label}
        </span>
      </td>
      <td className="hd-mono r">{called ? secs(r.latencyMs) : '–'}</td>
      <td className="hd-mono r">
        {r.tokensIn || r.tokensOut
          ? `${kilo(r.tokensIn)} · ${kilo(r.tokensOut)}`
          : '–'}
      </td>
      <td className="hd-mono r">{usd(r.costUsd)}</td>
      <td>
        {feature === 'recommender' && !called ? '—' : r.useful ? 'sim' : 'não'}
      </td>
      <td>
        {r.feedback === 1 ? (
          <Sym text="para cima">▲</Sym>
        ) : r.feedback === -1 ? (
          <Sym text="para baixo">▼</Sym>
        ) : null}
      </td>
      <td className="hd-ia-acts">
        {r.actionKinds.map((k) => ACTION_NAMES[k] ?? k).join(', ')}
      </td>
      <td>
        {r.userId ? (
          <RowMenu
            label={`Mais sobre a chamada de ${name}`}
            items={[
              ...(r.hasTranscript
                ? [
                    {
                      label: 'Ver a conversa',
                      onSelect: () => onTranscript(r.runId)
                    }
                  ]
                : []),
              {
                label: `Exceção para ${firstName(r.userName)} no ${feature === 'chat' ? 'chat' : 'recomendador'}…`,
                onSelect: () =>
                  onOverride({
                    userId: r.userId ?? undefined,
                    name,
                    email: r.userEmail,
                    feature,
                    variant: r.variant
                  })
              },
              {
                label: `Abrir ${firstName(r.userName)} em Pessoas`,
                to: r.userId
              },
              {
                label: 'Ver só as chamadas desta pessoa',
                onSelect: () =>
                  r.userId && onOnly(r.userId, firstName(r.userName))
              }
            ]}
          />
        ) : null}
      </td>
    </tr>
  )
}

type Transcript = Outputs['houdini']['ia']['transcript']
type TranscriptEvent = Transcript['events'][number]

/**
 * A conversa gravada de uma rodada (contas de teste): o pedido, os eventos na
 * ordem em que o app os recebeu, as ferramentas com argumentos e resultado, e
 * o JSON inteiro para colar numa conversa com o agente.
 */
function Conversa({ runId, onClose }: { runId: string; onClose: () => void }) {
  const trpc = useTRPC()
  const ref = useRef<HTMLDialogElement>(null)
  const data = useQuery(trpc.houdini.ia.transcript.queryOptions({ runId }))
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const t = data.data
  const message =
    t && typeof t.request.message === 'string' ? t.request.message : null
  return (
    <dialog
      ref={ref}
      className="hd-confirm hd-ia-conversa"
      aria-labelledby="ia-conv-h"
      onClose={onClose}
    >
      <h2 id="ia-conv-h">{message ? `“${message}”` : 'Conversa'}</h2>
      <span className="hd-mono hd-small">{runId}</span>
      {data.isPending ? (
        <p>Carregando…</p>
      ) : data.isError ? (
        <p>{getUserFacingMessage(data.error, 'A conversa não carregou.')}</p>
      ) : t ? (
        <>
          <ol className="hd-ia-conv">
            {mergeText(t.events).map((e, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lista fixa, na ordem gravada
              <li key={i}>
                <span className="hd-pill">{e.type}</span>
                <span>{eventLine(e)}</span>
              </li>
            ))}
          </ol>
          {t.tools.length ? (
            <>
              <h3 className="hd-ia-title">Ferramentas</h3>
              {t.tools.map((tool, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: na ordem chamada
                <details key={i} className="hd-ia-tool">
                  <summary className="hd-mono">{tool.name}</summary>
                  <pre>{JSON.stringify(tool.args, null, 2)}</pre>
                  <pre>{JSON.stringify(tool.result, null, 2)}</pre>
                </details>
              ))}
            </>
          ) : null}
          <details className="hd-ia-tool">
            <summary>JSON inteiro</summary>
            <pre>{JSON.stringify(t, null, 2)}</pre>
          </details>
        </>
      ) : null}
      <div className="hd-confirm-actions">
        <button
          type="button"
          className="hd-btn"
          onClick={() => ref.current?.close()}
        >
          Fechar
        </button>
      </div>
    </dialog>
  )
}

/** Junta os pedaços seguidos de `text` num só, como o app mostra. */
function mergeText(events: TranscriptEvent[]): TranscriptEvent[] {
  const out: TranscriptEvent[] = []
  for (const e of events) {
    const last = out.at(-1)
    if (e.type === 'text' && last?.type === 'text')
      out[out.length - 1] = { type: 'text', text: last.text + e.text }
    else out.push(e)
  }
  return out
}

function eventLine(e: TranscriptEvent): string {
  switch (e.type) {
    case 'run':
      return e.runId
    case 'blocked':
      return e.reason === 'limit' ? `limite do ${e.scope}` : 'IA fora do ar'
    case 'step':
      return `${e.label} · ${e.state}${e.detail ? ` · ${e.detail}` : ''}`
    case 'tool':
      return `${e.label} · ${e.state}${e.output ? ` · ${e.output}` : ''}`
    case 'bars':
      return e.bars.map((b, i) => `${i + 1}. ${b.name}`).join('  ')
    case 'text':
      return e.text
    case 'proposal':
      return JSON.stringify(e.proposal)
    case 'done':
      return [
        e.status,
        `${e.searches} busca(s)`,
        `${(e.thoughtMs / 1000).toFixed(1)} s`,
        e.chips.map((c) => c.label).join(', '),
        e.suggestions.join(' / ')
      ]
        .filter(Boolean)
        .join(' · ')
  }
}

/** O ⋯ da linha: um menu pequeno que fecha no Esc e no clique fora. */
function RowMenu({
  label,
  items
}: {
  label: string
  items: Array<{ label: string; onSelect?: () => void; to?: string }>
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const menuId = useId()
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !ref.current?.contains(event.target as Node)
      )
        setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  return (
    <div className="hd-ia-menu" ref={ref}>
      <button
        type="button"
        className="hd-ia-more-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" size={18} />
      </button>
      {open ? (
        <div className="hd-ia-pop" role="menu" id={menuId}>
          {items.map((item) =>
            item.to ? (
              <Link
                key={item.label}
                role="menuitem"
                to="/houdini/pessoas/$userId"
                params={{ userId: item.to }}
              >
                {item.label}
              </Link>
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  item.onSelect?.()
                }}
              >
                {item.label}
              </button>
            )
          )}
        </div>
      ) : null}
    </div>
  )
}

/* ---------- Exceções ---------- */

function ruleText(o: Pick<Override, 'feature' | 'rule' | 'variant'>) {
  if (o.rule === 'off') return 'IA desligada'
  return `sempre ${armOf(o.feature, o.variant)?.long ?? o.variant?.toUpperCase()}`
}

function Excecoes({ onNew }: { onNew: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const list = useQuery({
    ...trpc.houdini.ia.overrides.queryOptions(),
    meta: { errorToast: false }
  })
  const remove = useMutation(
    trpc.houdini.ia.removeOverride.mutationOptions({
      onSuccess: async () => {
        toast.success('Exceção removida.')
        await queryClient.invalidateQueries({
          queryKey: trpc.houdini.ia.pathKey()
        })
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível remover a exceção.')
        )
    })
  )
  return (
    <section className="hd-ia-overrides" aria-labelledby="ia-ov-h">
      <div className="hd-ia-ov-hd">
        <div>
          <h2 id="ia-ov-h" className="hd-ia-title">
            Exceções por pessoa
          </h2>
          <p className="hd-ia-sub">
            Desligar a IA ou fixar um modelo para uma pessoa numa função. Quem
            tem exceção sai da comparação do teste.
          </p>
        </div>
        <button
          type="button"
          className="hd-btn hd-btn-ink"
          aria-haspopup="dialog"
          onClick={onNew}
        >
          Nova exceção
        </button>
      </div>
      {list.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(
              list.error,
              'Não foi possível ler as exceções.'
            )}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void list.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !list.data ? (
        <div className="hd-skeleton" style={{ height: 120 }} />
      ) : (
        <div className="hd-ia-scroll">
          <table className="hd-ia-list is-overrides">
            <thead>
              <tr>
                <th scope="col">Pessoa</th>
                <th scope="col">Função</th>
                <th scope="col">Regra</th>
                <th scope="col">Prazo</th>
                <th scope="col">Quem criou</th>
                <th scope="col">
                  <span className="hd-sr">Remover</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.length ? (
                list.data.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <PersonLink id={o.userId} name={o.name} />
                    </td>
                    <td>{o.feature === 'chat' ? 'Chat' : 'Recomendador'}</td>
                    <td>
                      <span
                        className={
                          o.rule === 'off' ? 'hd-ia-strong' : undefined
                        }
                        title={`Motivo: ${o.reason}`}
                      >
                        {ruleText(o)}
                      </span>
                    </td>
                    <td className="hd-mono">
                      {o.expiresAt
                        ? `até ${dayMonth(o.expiresAt)}`
                        : 'sem prazo'}
                    </td>
                    <td>
                      {firstName(o.createdByName)}, {dayMonth(o.createdAt)}
                    </td>
                    <td className="r">
                      <button
                        type="button"
                        className="hd-ia-remove"
                        disabled={remove.isPending}
                        aria-label={`Remover a exceção de ${o.name ?? 'sem nome'} no ${o.feature === 'chat' ? 'chat' : 'recomendador'}`}
                        onClick={() => remove.mutate({ id: o.id })}
                      >
                        {remove.isPending && remove.variables?.id === o.id
                          ? 'Removendo…'
                          : 'Remover'}
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="hd-ia-faint">
                    Nenhuma exceção agora. Crie pela lista ou pelo ⋯ de uma
                    chamada.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/* ---------- janelas ---------- */

/**
 * `<dialog>` nativo: o fundo, o Esc e o foco preso vêm do navegador. No
 * computador, janela no meio; no celular, folha que sobe do pé.
 */
function Sheet({
  label,
  onClose,
  children
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o Esc do <dialog> já fecha pelo teclado
    <dialog
      ref={ref}
      className="hd-ia-dialog"
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) ref.current?.close()
      }}
    >
      <div className="hd-ia-dlg-body">
        <span className="hd-ia-grab" aria-hidden="true" />
        {children}
      </div>
    </dialog>
  )
}

function WeightsDialog({
  feature,
  value,
  busy,
  onClose,
  onSave
}: {
  feature: Feature
  value: Weights
  busy: boolean
  onClose: () => void
  onSave: (next: Weights) => void
}) {
  const [first, second] = ARMS[feature] as [
    (typeof ARMS)[Feature][number],
    (typeof ARMS)[Feature][number]
  ]
  const now = value[first.key] ?? 0
  const [a, setA] = useState(now)
  const id = useId()
  const title =
    feature === 'chat'
      ? 'Pesos do teste do chat'
      : 'Pesos do teste do recomendador'
  const before = `${now} / ${100 - now}`
  const after = `${a} / ${100 - a}`
  return (
    <Sheet label={title} onClose={onClose}>
      <div className="hd-ia-dlg">
        <h2 className="hd-ia-dlg-title">{title}</h2>
        <p className="hd-ia-sub">
          Quantas pessoas novas caem em cada braço. Quem já caiu num braço
          continua nele.
        </p>
        <div className="hd-ia-weights">
          <label htmlFor={id}>
            <span>{first.long}</span>
            <b className="hd-mono">{a}%</b>
          </label>
          <input
            id={id}
            type="range"
            min={0}
            max={100}
            step={5}
            value={a}
            aria-valuetext={`${first.long} ${a}%, ${second.long} ${100 - a}%`}
            onChange={(event) => setA(Number(event.target.value))}
          />
          <p>
            <span>{second.long}</span>
            <b className="hd-mono">{100 - a}%</b>
          </p>
        </div>
        <p className="hd-small" style={{ margin: 0 }}>
          Hoje: {before}. Fica no Grimório com o seu nome.
        </p>
        <div className="hd-ia-dlg-actions">
          <button type="button" className="hd-btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="hd-btn hd-btn-ink"
            disabled={busy || a === now}
            onClick={() => onSave({ [first.key]: a, [second.key]: 100 - a })}
          >
            {busy
              ? 'Mudando…'
              : a === now
                ? `Fica em ${before}`
                : `Mudar para ${after}`}
          </button>
        </div>
      </div>
    </Sheet>
  )
}

type OverridePreset = {
  userId?: string
  name?: string
  email?: string | null
  feature?: Feature
  /** O braço da chamada de onde a exceção saiu. */
  variant?: string
}

const DEADLINES = [
  { value: 7, label: '7 dias' },
  { value: 30, label: '30 dias' },
  { value: null, label: 'Sem prazo' }
] as const

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function OverrideDialog({
  preset,
  onClose
}: {
  preset: OverridePreset
  onClose: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const errorId = useId()
  const [email, setEmail] = useState('')
  const [feature, setFeature] = useState<Feature>(preset.feature ?? 'chat')
  const [rule, setRule] = useState<'variant' | 'off'>('variant')
  const [variant, setVariant] = useState<string>(
    preset.feature === feature && preset.variant
      ? preset.variant
      : (ARMS[feature][0]?.key ?? 'a')
  )
  const [days, setDays] = useState<7 | 30 | null>(30)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const create = useMutation(
    trpc.houdini.ia.createOverride.mutationOptions({
      onSuccess: async () => {
        toast.success('Exceção criada.')
        await queryClient.invalidateQueries({
          queryKey: trpc.houdini.ia.pathKey()
        })
        onClose()
      },
      onError: (e) =>
        setError(
          e.data?.code === 'NOT_FOUND' || e.data?.code === 'BAD_REQUEST'
            ? e.message
            : getUserFacingMessage(e, 'Não foi possível criar a exceção.')
        )
    })
  )
  const arms = ARMS[feature]
  const chosen = arms.some((a) => a.key === variant)
    ? variant
    : (arms[0]?.key ?? 'a')
  const until = days ? dayMonth(new Date(Date.now() + days * 86_400_000)) : null
  const who = preset.userId
    ? { userId: preset.userId }
    : { email: email.trim().toLowerCase() }
  const valid =
    reason.trim().length >= 3 &&
    (preset.userId ? true : EMAIL_RE.test(email.trim()))
  const presetArm =
    preset.feature && preset.variant
      ? armOf(preset.feature, preset.variant)
      : null

  return (
    <Sheet
      label={preset.name ? `Exceção para ${preset.name}` : 'Nova exceção'}
      onClose={onClose}
    >
      <form
        method="post"
        className="hd-ia-dlg"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid || create.isPending) return
          setError(null)
          create.mutate({
            ...who,
            feature,
            rule,
            variant:
              rule === 'variant' ? (chosen as 'a' | 'b' | 'c') : undefined,
            days,
            reason: reason.trim()
          })
        }}
      >
        <div>
          <h2 className="hd-ia-dlg-title">
            {preset.name ? `Exceção para ${preset.name}` : 'Nova exceção'}
          </h2>
          {preset.userId ? (
            <p className="hd-ia-sub">
              {[
                preset.email,
                presetArm
                  ? `chamada no braço ${presetArm.key.toUpperCase()} do ${preset.feature === 'chat' ? 'chat' : 'recomendador'}`
                  : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
        </div>

        {preset.userId ? null : (
          <label className="hd-ia-field">
            E-mail da pessoa
            <input
              className="hd-input"
              type="email"
              inputMode="email"
              autoComplete="off"
              enterKeyHint="next"
              required
              value={email}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        )}

        <div className="hd-ia-dlg-row">
          <span className="hd-ia-dlg-label" id={`${errorId}-f`}>
            Função
          </span>
          <fieldset className="hd-seg" aria-labelledby={`${errorId}-f`}>
            {(['chat', 'recommender'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={feature === f}
                onClick={() => setFeature(f)}
              >
                {f === 'chat' ? 'Chat' : 'Recomendador'}
              </button>
            ))}
          </fieldset>
        </div>

        <fieldset className="hd-ia-choices">
          <legend className="hd-ia-dlg-label">O que fazer</legend>
          <label className="hd-ia-choice">
            <input
              type="radio"
              name="rule"
              checked={rule === 'variant'}
              onChange={() => setRule('variant')}
            />
            <span>
              <b>Usar sempre um modelo</b>
              <span>
                {feature === 'chat'
                  ? 'Troca o braço sorteado só para esta pessoa.'
                  : 'Troca o braço sorteado só para esta pessoa, a partir da próxima rodada.'}
              </span>
            </span>
          </label>
          {rule === 'variant' ? (
            <fieldset className="hd-ia-arms-pick" aria-label="Braço">
              {arms.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  aria-pressed={chosen === a.key}
                  onClick={() => setVariant(a.key)}
                >
                  {a.long}
                </button>
              ))}
            </fieldset>
          ) : null}
          <label className="hd-ia-choice">
            <input
              type="radio"
              name="rule"
              checked={rule === 'off'}
              onChange={() => setRule('off')}
            />
            <span>
              <b>Desligar a IA</b>
              <span>
                {feature === 'chat'
                  ? 'O chat diz "indisponível" para esta pessoa.'
                  : 'A partir da próxima rodada, só pelo algoritmo, fora do teste.'}
              </span>
            </span>
          </label>
        </fieldset>

        <div className="hd-ia-dlg-row">
          <span className="hd-ia-dlg-label" id={`${errorId}-d`}>
            Até
          </span>
          <fieldset className="hd-seg" aria-labelledby={`${errorId}-d`}>
            {DEADLINES.map((d) => (
              <button
                key={d.label}
                type="button"
                aria-pressed={days === d.value}
                onClick={() => setDays(d.value)}
              >
                {d.label}
              </button>
            ))}
          </fieldset>
        </div>

        <label className="hd-ia-field">
          Motivo
          <input
            className="hd-input"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={200}
            required
            value={reason}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {error ? (
          <p id={errorId} className="hd-ia-err" role="alert">
            {error}
          </p>
        ) : null}
        <p className="hd-small" style={{ margin: 0 }}>
          Vale na próxima mensagem. As chamadas desta pessoa deixam de contar na
          comparação do teste enquanto durar. Fica no Grimório.
        </p>
        <div className="hd-ia-dlg-actions">
          <button type="button" className="hd-btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="hd-btn hd-btn-ink"
            disabled={!valid || create.isPending}
          >
            {create.isPending
              ? 'Criando…'
              : until
                ? `Criar exceção até ${until}`
                : 'Criar exceção sem prazo'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
