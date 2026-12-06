import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { BarChart } from '@/components/houdini/charts'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/faturamento')({
  head: () => ({ meta: [{ title: 'Faturamento · Houdini' }] }),
  component: FaturamentoPage
})

type Overview = inferRouterOutputs<AppRouter>['houdiniCrmBilling']['overview']
type Month = Overview['months'][number]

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

/** "8,5" ou "8.5" → 8.5; vazio é 0; o que não é % com até 2 casas é `NaN`. */
function parseRate(text: string) {
  const t = text.trim().replace(',', '.')
  if (!t) return 0
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return Number.NaN
  const n = Number(t)
  return n <= 100 ? n : Number.NaN
}

function FaturamentoPage() {
  const trpc = useTRPC()
  const overview = useQuery({
    ...trpc.houdiniCrmBilling.overview.queryOptions(),
    meta: { errorToast: false }
  })
  const o = overview.data
  const [picked, setPicked] = useState<string | null>(null)
  const month = o?.months.find((m) => m.month === picked) ?? o?.months[0]

  return (
    <div className="hd-page">
      <PageHead
        title="Faturamento"
        summary="O caixa que as assinaturas de hoje trazem em cada mês, já sem o imposto."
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
            <Resumo o={o} />
            <Imposto rate={o.taxRate} />
          </div>
          <Meses o={o} month={month} onPick={setPicked} />
          <Detalhe month={month} rate={o.taxRate} />
        </div>
      )}
    </div>
  )
}

function Resumo({ o }: { o: Overview }) {
  const now = o.months[0] as Month
  return (
    <section className="hd-card" aria-labelledby="fat-now-h">
      <div>
        <h2 id="fat-now-h" className="hd-num-title">
          Caixa de {monthName(now.month)}
        </h2>
        <p className="hd-num-total">
          <b>{money(now.net)}</b> líquido · {money(now.gross)} bruto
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
          Sai do bruto de cada mês, em centavos arredondados.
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

function Meses({
  o,
  month,
  onPick
}: {
  o: Overview
  month: Month
  onPick: (month: string) => void
}) {
  const total = o.months.reduce(
    (a, m) => ({
      gross: a.gross + m.gross,
      tax: a.tax + m.tax,
      net: a.net + m.net
    }),
    { gross: 0, tax: 0, net: 0 }
  )
  return (
    <section className="hd-card hd-num-mov" aria-labelledby="fat-months-h">
      <div>
        <h2 id="fat-months-h" className="hd-num-title">
          Caixa nos próximos 12 meses
        </h2>
        <p className="hd-num-sub">
          Projeção com as assinaturas de hoje: não há fatura guardada, então bar
          novo, troca de plano ou cancelamento mudam os números. Toque num mês
          para ver as cobranças.
        </p>
      </div>
      <BarChart
        points={o.months.map((m) => ({ day: `${m.month}-01`, n: m.net / 100 }))}
        unit="líquido"
        label="Caixa líquido por mês"
        format={(n) => brlRound.format(n)}
        tip={(n) => `${brl.format(n)} líquido`}
        name={monthShort}
        marked={`${month.month}-01`}
        onPick={(day) => onPick(day.slice(0, 7))}
        height={170}
      />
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
          <tbody>
            {o.months.map((m) => (
              <tr key={m.month} aria-selected={m.month === month.month}>
                <th scope="row">
                  <button
                    type="button"
                    className="hd-fat-month"
                    aria-pressed={m.month === month.month}
                    onClick={() => onPick(m.month)}
                  >
                    {monthName(m.month)}
                  </button>
                </th>
                <td className="hd-mono">{reais(m.gross)}</td>
                <td className="hd-mono">{reais(m.tax)}</td>
                <td className="hd-mono">
                  <b>{reais(m.net)}</b>
                </td>
                <td className="hd-mono">{num.format(m.charges.length)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">12 meses</th>
              <td className="hd-mono">{reais(total.gross)}</td>
              <td className="hd-mono">{reais(total.tax)}</td>
              <td className="hd-mono">
                <b>{reais(total.net)}</b>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}

function Detalhe({ month, rate }: { month: Month; rate: number }) {
  return (
    <section className="hd-card" aria-labelledby="fat-detail-h">
      <div>
        <h2 id="fat-detail-h" className="hd-num-title">
          Cobranças de {monthName(month.month)}
        </h2>
        <p className="hd-num-total">
          <b>{money(month.net)}</b> líquido · {money(month.gross)} bruto,{' '}
          {money(month.tax)} de imposto ({rate.toLocaleString('pt-BR')}%)
        </p>
      </div>
      {month.charges.length ? (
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
              {month.charges.map((c) => (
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
                      {c.founder ? (
                        <span className="hd-pill">Fundador</span>
                      ) : null}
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
      ) : (
        <p className="hd-empty">Nenhuma cobrança cai neste mês.</p>
      )}
    </section>
  )
}
