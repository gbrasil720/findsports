import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { BarChart } from '@/components/houdini/charts'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/faturamento')({
  head: () => ({ meta: [{ title: 'Faturamento · Houdini' }] }),
  component: FaturamentoPage
})

type Outputs = inferRouterOutputs<AppRouter>['houdiniCrmBilling']
type Overview = Outputs['overview']
type Received = Outputs['received']
type Charge = Overview['months'][number]['charges'][number]
type Payment = Received['months'][number]['payments'][number]

/**
 * Um mês da tela: os passados só com o realizado, o atual com o que já
 * entrou e o que falta entrar, os seguintes só com a projeção.
 */
type Row = {
  month: string
  kind: 'past' | 'now' | 'next'
  gross: number
  tax: number
  net: number
  /** O líquido que já entrou (a parte sólida da barra). */
  done: number
  payments: Payment[]
  charges: Charge[]
}

const num = new Intl.NumberFormat('pt-BR')
const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL'
})
const brlRound = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0
})
const money = (cents: number) => brl.format(cents / 100)
const decimal = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})
/** Sem o "R$": na tabela dos meses ele está no cabeçalho, e cabe no celular. */
const reais = (cents: number) => decimal.format(cents / 100)

/** "dezembro de 2026" de "2026-12". */
const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  })

/** "dez" de "2026-12-01". */
const monthShort = (day: string) =>
  new Date(`${day.slice(0, 7)}-15T12:00:00Z`)
    .toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' })
    .replace('.', '')

/** "20/12" de "2026-12-20". */
const dayMonth = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

const PROVIDER = { stripe: 'Stripe', abacatepay: 'AbacatePay' } as const

/** "8,5" ou "8.5" → 8.5; vazio é 0; o que não é % com até 2 casas é `NaN`. */
function parseRate(text: string) {
  const t = text.trim().replace(',', '.')
  if (!t) return 0
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return Number.NaN
  const n = Number(t)
  return n <= 100 ? n : Number.NaN
}

/** Junta a projeção e o realizado (quando há pagamento) nos meses da tela. */
function rowsOf(o: Overview, r: Received | undefined): Row[] {
  const rows: Row[] = o.months.map((m, i) => ({
    ...m,
    kind: i === 0 ? 'now' : 'next',
    done: 0,
    payments: []
  }))
  if (!r?.any) return rows
  const now = r.months[r.months.length - 1]
  const first = rows[0]
  if (now && first) {
    rows[0] = {
      ...first,
      gross: first.gross + now.gross,
      tax: first.tax + now.tax,
      net: first.net + now.net,
      done: now.net,
      payments: now.payments
    }
  }
  const past = r.months
    .slice(0, -1)
    .map((m): Row => ({ ...m, kind: 'past', done: m.net, charges: [] }))
  return [...past, ...rows]
}

function FaturamentoPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const overview = useQuery({
    ...trpc.houdiniCrmBilling.overview.queryOptions(),
    meta: { errorToast: false }
  })
  const received = useQuery({
    ...trpc.houdiniCrmBilling.received.queryOptions(),
    meta: { errorToast: false },
    retry: false
  })
  // "Atualizar" pula o cache do servidor e põe a resposta no lugar da atual.
  const refresh = useMutation({
    mutationFn: () =>
      queryClient.fetchQuery({
        ...trpc.houdiniCrmBilling.received.queryOptions({ fresh: true }),
        staleTime: 0
      }),
    onSuccess: (data) =>
      queryClient.setQueryData(
        trpc.houdiniCrmBilling.received.queryKey(),
        data
      ),
    onError: (error) =>
      toast.error(
        getUserFacingMessage(error, 'Não foi possível atualizar o realizado.')
      )
  })
  const o = overview.data
  const rows = o ? rowsOf(o, received.data) : []
  const [picked, setPicked] = useState<string | null>(null)
  const month =
    rows.find((m) => m.month === picked) ?? rows.find((m) => m.kind === 'now')

  return (
    <div className="hd-page">
      <PageHead
        title="Faturamento"
        summary="O caixa que entrou e o que as assinaturas de hoje trazem em cada mês, já sem o imposto."
      />
      {overview.isError && !o ? (
        <div className="hd-card hd-fat-fail" role="alert">
          <span>Não foi possível ler o faturamento.</span>
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => void overview.refetch()}
          >
            Tentar de novo
          </button>
        </div>
      ) : !o || !month ? (
        <div className="hd-numeros">
          <div className="hd-skeleton" style={{ height: 200 }} />
          <div className="hd-skeleton" style={{ height: 320 }} />
        </div>
      ) : (
        <div className="hd-numeros">
          <div className="hd-num-pair">
            <Resumo o={o} now={rows.find((m) => m.kind === 'now') ?? month} />
            <Imposto rate={o.taxRate} />
          </div>
          <Meses
            rows={rows}
            month={month}
            onPick={setPicked}
            realizado={
              <Realizado
                query={received}
                refreshing={refresh.isPending}
                onRefresh={() => refresh.mutate()}
              />
            }
          />
          <Detalhe month={month} rate={o.taxRate} />
        </div>
      )}
    </div>
  )
}

function Resumo({ o, now }: { o: Overview; now: Row }) {
  const coming = now.gross - now.payments.reduce((a, p) => a + p.cents, 0)
  return (
    <section className="hd-card" aria-labelledby="fat-now-h">
      <div>
        <h2 id="fat-now-h" className="hd-num-title">
          Caixa de {monthName(now.month)}
        </h2>
        <p className="hd-num-total">
          <b>{money(now.net)}</b> líquido · {money(now.gross)} bruto
        </p>
        <p className="hd-num-sub">
          {now.payments.length
            ? `${money(now.gross - coming)} já entrou, ${money(coming)} a entrar até o fim do mês.`
            : `${money(coming)} a entrar de hoje até o fim do mês.`}
        </p>
      </div>
      <dl className="hd-num-kpis hd-cm-kpis hd-fat-kpis">
        <div>
          <dt>MRR hoje</dt>
          <dd>{brlRound.format(o.mrr / 100)}</dd>
        </div>
        <div>
          <dt>Bares pagando</dt>
          <dd>{num.format(o.payingBars)}</dd>
        </div>
        <div>
          <dt>Imposto do mês</dt>
          <dd>{brlRound.format(now.tax / 100)}</dd>
        </div>
      </dl>
      <p className="hd-small hd-fat-note">
        {o.late.count
          ? `${num.format(o.late.count)} ${o.late.count === 1 ? 'cobrança atrasada' : 'cobranças atrasadas'}, ${money(o.late.cents)}, fora da projeção até o pagamento.`
          : 'Nenhuma cobrança atrasada.'}
      </p>
    </section>
  )
}

function Imposto({ rate }: { rate: number }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const shown = rate.toLocaleString('pt-BR')
  const [text, setText] = useState(shown)
  useEffect(() => setText(shown), [shown])
  const next = parseRate(text)
  const bad = Number.isNaN(next)
  const changed = !bad && next !== rate

  const save = useMutation(
    trpc.houdiniCrm.config.set.mutationOptions({
      onSuccess: async () => {
        toast.success('Imposto salvo. Anotado no Grimório.')
        await queryClient.invalidateQueries({
          queryKey: trpc.houdiniCrmBilling.pathKey()
        })
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível salvar o imposto.')
        )
    })
  )

  return (
    <form
      method="post"
      className="hd-card"
      aria-labelledby="fat-tax-h"
      onSubmit={(e) => {
        e.preventDefault()
        if (changed) save.mutate({ key: 'crm.tax_rate', value: next })
      }}
    >
      <div>
        <h2 id="fat-tax-h" className="hd-num-title">
          Imposto
        </h2>
        <p className="hd-num-sub">
          Sai do bruto de cada mês, realizado e projeção, em centavos
          arredondados.
        </p>
      </div>
      <div className="hd-fat-tax">
        <label className="hd-label">
          <span>Imposto sobre o faturamento (%)</span>
          <input
            className="hd-input hd-mono"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            aria-invalid={bad || undefined}
            aria-describedby={bad ? 'fat-tax-err' : undefined}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className="hd-btn hd-btn-ink"
          disabled={!changed || save.isPending}
        >
          {save.isPending ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
      {bad ? (
        <span id="fat-tax-err" className="hd-cm-err">
          Use um número de 0 a 100, com até duas casas.
        </span>
      ) : rate === 0 ? (
        <p className="hd-small hd-fat-note">
          Imposto em 0%. Defina para ver o líquido.
        </p>
      ) : null}
    </form>
  )
}

/** De onde vem o realizado, e o que fazer quando ele não veio. */
function Realizado({
  query,
  refreshing,
  onRefresh
}: {
  query: {
    data: Received | undefined
    error: unknown
    isError: boolean
    isFetching: boolean
    refetch: () => unknown
  }
  refreshing: boolean
  onRefresh: () => void
}) {
  const r = query.data
  if (query.isError && !r) {
    return (
      <div className="hd-fat-state is-fail" role="alert">
        <span>
          {getUserFacingMessage(
            query.error,
            'Não foi possível ler o realizado.'
          )}{' '}
          A projeção segue abaixo.
        </span>
        <button
          type="button"
          className="hd-btn is-sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? 'Tentando…' : 'Tentar de novo'}
        </button>
      </div>
    )
  }
  if (!r) {
    return (
      <p className="hd-fat-state hd-small" aria-live="polite">
        Lendo os pagamentos no Stripe e na AbacatePay…
      </p>
    )
  }
  const missing = r.missing.map((p) => PROVIDER[p])
  const text =
    missing.length === 2
      ? 'Stripe e AbacatePay não estão configurados neste ambiente, sem realizado.'
      : [
          missing.length === 1
            ? `${missing[0]} não está configurado neste ambiente. O realizado mostra só ${missing[0] === 'Stripe' ? 'a AbacatePay' : 'o Stripe'}.`
            : null,
          r.any
            ? 'Lido no Stripe e na AbacatePay há menos de 5 minutos.'
            : 'Nenhum pagamento recebido ainda.'
        ]
          .filter(Boolean)
          .join(' ')
  return (
    <div className="hd-fat-state">
      <span className="hd-small">{text}</span>
      {missing.length < 2 ? (
        <button
          type="button"
          className="hd-btn is-sm"
          disabled={refreshing}
          onClick={onRefresh}
        >
          {refreshing ? 'Atualizando…' : 'Atualizar'}
        </button>
      ) : null}
    </div>
  )
}

function Meses({
  rows,
  month,
  onPick,
  realizado
}: {
  rows: Row[]
  month: Row
  onPick: (month: string) => void
  realizado: ReactNode
}) {
  const sum = (list: Row[], pick: (m: Row) => number) =>
    list.reduce((a, m) => a + pick(m), 0)
  const past = rows.filter((m) => m.kind === 'past')
  const ahead = rows.filter((m) => m.kind !== 'past')
  const groups = [
    ...(past.length
      ? [{ title: 'Realizado (Stripe e AbacatePay)', list: past }]
      : []),
    {
      title: 'Projeção com as assinaturas de hoje',
      list: ahead
    }
  ]

  return (
    <section className="hd-card hd-num-mov" aria-labelledby="fat-months-h">
      <div>
        <h2 id="fat-months-h" className="hd-num-title">
          Caixa mês a mês
        </h2>
        <p className="hd-num-sub">
          O que entrou nos últimos 12 meses e o que deve entrar no mês atual e
          nos 11 seguintes. Bar novo, troca de plano ou cancelamento mudam a
          projeção. Toque num mês para ver as cobranças.
        </p>
      </div>
      {realizado}
      <BarChart
        points={rows.map((m) => ({
          day: `${m.month}-01`,
          n: Math.max(0, m.net) / 100,
          done: Math.max(0, m.done) / 100
        }))}
        unit="líquido"
        label="Caixa líquido por mês"
        format={(n) => brlRound.format(n)}
        tip={(n) => `${brl.format(n)} líquido`}
        name={monthShort}
        marked={`${month.month}-01`}
        onPick={(day) => onPick(day.slice(0, 7))}
        height={170}
      />
      <ul className="hd-chart-legend hd-fat-legend">
        {past.length ? (
          <li>
            <i data-kind="done" /> Realizado (Stripe e AbacatePay)
          </li>
        ) : null}
        <li>
          <i data-kind="proj" /> Projeção com as assinaturas de hoje
        </li>
      </ul>
      <div className="hd-table-wrap is-flat">
        <table className="hd-table hd-fat-table hd-fat-months">
          <thead>
            <tr>
              <th scope="col">Mês</th>
              <th scope="col" className="is-num">
                Bruto (R$)
              </th>
              <th scope="col" className="is-num">
                Imposto (R$)
              </th>
              <th scope="col" className="is-num">
                Líquido (R$)
              </th>
              <th scope="col" className="is-num">
                Cobranças
              </th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.title}>
              <tr className="hd-fat-group">
                <th scope="colgroup" colSpan={5}>
                  {g.title}
                </th>
              </tr>
              {g.list.map((m) => (
                <tr key={m.month} aria-selected={m.month === month.month}>
                  <th scope="row">
                    <button
                      type="button"
                      className="hd-fat-month"
                      aria-pressed={m.month === month.month}
                      onClick={() => onPick(m.month)}
                    >
                      {monthName(m.month)}
                      {m.kind === 'now' ? (
                        <span className="hd-fat-now">mês atual</span>
                      ) : null}
                    </button>
                  </th>
                  <td className="hd-mono">{reais(m.gross)}</td>
                  <td className="hd-mono">{reais(m.tax)}</td>
                  <td className="hd-mono">
                    <b>{reais(m.net)}</b>
                  </td>
                  <td className="hd-mono">
                    {num.format(m.charges.length + m.payments.length)}
                  </td>
                </tr>
              ))}
              <tr className="hd-fat-sum">
                <th scope="row">
                  {g.list === past
                    ? '12 meses realizados'
                    : '12 meses à frente'}
                </th>
                <td className="hd-mono">
                  {reais(sum(g.list, (m) => m.gross))}
                </td>
                <td className="hd-mono">{reais(sum(g.list, (m) => m.tax))}</td>
                <td className="hd-mono">
                  <b>{reais(sum(g.list, (m) => m.net))}</b>
                </td>
                <td />
              </tr>
            </tbody>
          ))}
        </table>
      </div>
    </section>
  )
}

function Detalhe({ month, rate }: { month: Row; rate: number }) {
  const title =
    month.kind === 'past'
      ? `Recebido em ${monthName(month.month)}`
      : `Cobranças de ${monthName(month.month)}`
  return (
    <section className="hd-card" aria-labelledby="fat-detail-h">
      <div>
        <h2 id="fat-detail-h" className="hd-num-title">
          {title}
        </h2>
        <p className="hd-num-total">
          <b>{money(month.net)}</b> líquido · {money(month.gross)} bruto,{' '}
          {money(month.tax)} de imposto ({rate.toLocaleString('pt-BR')}%)
        </p>
      </div>
      {month.kind === 'past' ? (
        <Pagamentos list={month.payments} />
      ) : month.kind === 'now' ? (
        <>
          {month.payments.length ? (
            <div className="hd-fat-part">
              <h3 className="hd-h2">Já entrou</h3>
              <Pagamentos list={month.payments} />
            </div>
          ) : null}
          <div className="hd-fat-part">
            {month.payments.length ? <h3 className="hd-h2">A entrar</h3> : null}
            <Cobrancas list={month.charges} />
          </div>
        </>
      ) : (
        <Cobrancas list={month.charges} />
      )}
    </section>
  )
}

function Pagamentos({ list }: { list: Payment[] }) {
  if (!list.length) {
    return <p className="hd-empty">Nenhum pagamento neste mês.</p>
  }
  return (
    <div className="hd-table-wrap is-flat">
      <table className="hd-table hd-fat-table hd-fat-detail hd-fat-paid">
        <thead>
          <tr>
            <th scope="col">Bar</th>
            <th scope="col">Forma</th>
            <th scope="col" className="is-num">
              Pago em
            </th>
            <th scope="col" className="is-num">
              Valor
            </th>
            <th scope="col" className="is-num">
              Fatura
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.id}>
              <th scope="row">
                {p.barId && p.barName ? (
                  <Link
                    to="/houdini/bares/$barId"
                    params={{ barId: p.barId }}
                    className="hd-fat-name"
                  >
                    {p.barName}
                  </Link>
                ) : (
                  <span className="hd-small">Bar não encontrado</span>
                )}
              </th>
              <td>{p.pix ? 'Pix' : 'Cartão'}</td>
              <td className="hd-mono" data-label="Pago em">
                {dayMonth(p.day)}/{p.day.slice(0, 4)}
              </td>
              <td className="hd-mono">{money(p.cents)}</td>
              <td className="hd-mono">
                {p.url ? (
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                    className="hd-link-quiet"
                  >
                    Ver no Stripe
                  </a>
                ) : (
                  <span className="hd-small">Sem fatura no Pix</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Cobrancas({ list }: { list: Charge[] }) {
  if (!list.length) {
    return <p className="hd-empty">Nenhuma cobrança cai neste mês.</p>
  }
  return (
    <div className="hd-table-wrap is-flat">
      <table className="hd-table hd-fat-table hd-fat-detail">
        <thead>
          <tr>
            <th scope="col">Bar</th>
            <th scope="col">Plano</th>
            <th scope="col" className="is-num">
              Dia
            </th>
            <th scope="col" className="is-num">
              Valor
            </th>
            <th scope="col" className="is-num">
              Pago desde
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((c) => (
            <tr key={`${c.barId}-${c.day}`}>
              <th scope="row">
                <span className="hd-fat-bar">
                  <Link
                    to="/houdini/bares/$barId"
                    params={{ barId: c.barId }}
                    className="hd-fat-name"
                  >
                    {c.barName}
                  </Link>
                  {c.leadId ? (
                    <Link
                      to="/houdini/clientes"
                      search={{ lead: c.leadId }}
                      className="hd-link-quiet"
                    >
                      Ver no Comercial
                    </Link>
                  ) : null}
                </span>
              </th>
              <td>
                <span className="hd-fat-plan">
                  {PLAN_NAMES[c.plan]} · {c.annual ? 'anual' : 'mensal'} ·{' '}
                  {c.pix ? 'Pix' : 'cartão'}
                  {c.founder ? <span className="hd-pill">Fundador</span> : null}
                </span>
              </td>
              <td className="hd-mono" data-label="Dia">
                {dayMonth(c.day)}
              </td>
              <td className="hd-mono">{money(c.cents)}</td>
              <td className="hd-mono" data-label="Pago desde">
                {c.paidSince
                  ? `${dayMonth(c.paidSince)}/${c.paidSince.slice(0, 4)}`
                  : 'primeira cobrança'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
