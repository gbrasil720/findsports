import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useState } from 'react'

import { BarChart, bucket, HBars, LineChart } from '@/components/houdini/charts'
import { downloadCsv, toCsv } from '@/components/houdini/csv'
import { PageHead } from '@/components/houdini/shell'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/numeros')({
  head: () => ({ meta: [{ title: 'Números · Houdini' }] }),
  component: NumerosPage
})

type Numeros = inferRouterOutputs<AppRouter>['houdini']['numeros']['overview']
type Days = 7 | 30 | 90 | 365

const PERIODS: ReadonlyArray<{ days: Days; label: string }> = [
  { days: 7, label: '7 dias' },
  { days: 30, label: '30 dias' },
  { days: 90, label: '90 dias' },
  { days: 365, label: '12 meses' }
]

const num = new Intl.NumberFormat('pt-BR')
const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0
})
const pct = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '—'
const sum = (points: ReadonlyArray<{ n: number }>) =>
  points.reduce((a, p) => a + p.n, 0)

/** "Anúncio copa-dez", "Instagram", "Direto, sem etiqueta". */
function originLabel(o: Numeros['origins'][number]) {
  if (!o.source) return 'Direto, sem etiqueta'
  return o.campaign ? `${o.source} · ${o.campaign}` : o.source
}

const SERIES = [
  {
    key: 'attendances',
    short: 'Presenças',
    title: 'Presenças marcadas',
    sub: '"Vou assistir aqui"',
    unit: 'presenças'
  },
  {
    key: 'visits',
    short: 'Visitas',
    title: 'Visitas verificadas',
    sub: 'código validado ou check-in',
    unit: 'visitas'
  },
  {
    key: 'interest',
    short: 'Interesse',
    title: 'Interesse nos bares',
    sub: 'rota, WhatsApp e telefone',
    unit: 'ações'
  }
] as const

type Movimento = (typeof SERIES)[number]['key'] | 'all'

function planilha(n: Numeros) {
  const rows: unknown[][] = [
    [
      'dia',
      'torcedores novos',
      'bares novos',
      'presenças',
      'visitas',
      'interesse'
    ]
  ]
  n.series.fans.forEach((d, i) => {
    rows.push([
      d.day,
      d.n,
      n.series.bars[i]?.n ?? 0,
      n.series.attendances[i]?.n ?? 0,
      n.series.visits[i]?.n ?? 0,
      n.series.interest[i]?.n ?? 0
    ])
  })
  return toCsv(rows)
}

function NumerosPage() {
  const trpc = useTRPC()
  const [days, setDays] = useState<Days>(30)
  const [movimento, setMovimento] = useState<Movimento>('all')
  const numbers = useQuery({
    ...trpc.houdini.numeros.overview.queryOptions({ days }),
    placeholderData: (previous) => previous
  })
  const n = numbers.data
  // Enquanto o período novo carrega, os rótulos e a planilha são os da
  // resposta à vista, não os do botão marcado.
  const shown = n?.days ?? days
  const single = SERIES.find((s) => s.key === movimento)
  const period = PERIODS.find((p) => p.days === shown)?.label ?? ''

  return (
    <div className="hd-page">
      <PageHead
        title="Números"
        actions={
          <>
            <fieldset className="hd-seg" aria-label="Período">
              {PERIODS.map((p) => (
                <button
                  key={p.days}
                  type="button"
                  aria-pressed={days === p.days}
                  onClick={() => setDays(p.days)}
                >
                  {p.label}
                </button>
              ))}
            </fieldset>
            <button
              type="button"
              className="hd-btn"
              disabled={!n || numbers.isPlaceholderData}
              onClick={() =>
                n && downloadCsv(`onside-numeros-${n.days}d.csv`, planilha(n))
              }
            >
              Baixar planilha
            </button>
          </>
        }
      />

      {numbers.isError ? (
        <div className="hd-card">
          <p className="hd-small" style={{ margin: 0 }}>
            Não foi possível ler os números.
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void numbers.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !n ? (
        <div className="hd-skeleton" style={{ height: 340 }} />
      ) : (
        <div className="hd-numeros" aria-busy={numbers.isFetching || undefined}>
          <section className="hd-card hd-num-fans" aria-labelledby="fans-h">
            <div className="hd-num-fans-hd">
              <div>
                <h2 id="fans-h" className="hd-num-title">
                  Torcedores
                </h2>
                <p className="hd-num-sub">contas de torcedor, sem as de bar</p>
              </div>
              <dl className="hd-num-kpis">
                <div>
                  <dt>Total</dt>
                  <dd>{num.format(n.fans.total)}</dd>
                </div>
                <div>
                  <dt>Novos em {period}</dt>
                  <dd>+{num.format(n.fans.novos)}</dd>
                </div>
                <div>
                  <dt>Ativos na semana</dt>
                  <dd>{num.format(n.fans.active)}</dd>
                </div>
                <div>
                  <dt>Com onboarding</dt>
                  <dd>{pct(n.fans.onboarded, n.fans.total)}</dd>
                </div>
              </dl>
            </div>
            <div className="hd-num-fans-body">
              <div>
                <p className="hd-num-label">
                  Novos por {bucket(n.series.fans).unit}
                </p>
                <BarChart
                  points={n.series.fans}
                  unit="torcedores"
                  label={`Torcedores novos por ${bucket(n.series.fans).unit}`}
                  height={170}
                />
              </div>
              <div>
                <p className="hd-num-label">De onde vieram, {period}</p>
                {n.origins.length ? (
                  <HBars
                    rows={n.origins.map((o) => ({
                      key: `${o.source}|${o.campaign}`,
                      label: originLabel(o),
                      n: o.n
                    }))}
                  />
                ) : (
                  <p className="hd-small">Nenhum torcedor novo no período.</p>
                )}
              </div>
            </div>
          </section>

          <section className="hd-card hd-num-mov" aria-labelledby="mov-h">
            <div className="hd-num-fans-hd">
              <div>
                <h2 id="mov-h" className="hd-num-title">
                  Movimento nos bares
                </h2>
                <p className="hd-num-sub">
                  {single
                    ? `${num.format(sum(n.series[single.key]))} ${single.unit} em ${period}, ${single.sub}`
                    : `por ${bucket(n.series.attendances).unit}, em ${period}`}
                </p>
              </div>
              <fieldset className="hd-seg" aria-label="O que o gráfico mostra">
                {[{ key: 'all', title: 'Tudo' } as const, ...SERIES].map(
                  (s) => (
                    <button
                      key={s.key}
                      type="button"
                      aria-pressed={movimento === s.key}
                      onClick={() => setMovimento(s.key)}
                    >
                      {s.key === 'all' ? s.title : s.short}
                    </button>
                  )
                )}
              </fieldset>
            </div>
            {single ? (
              <BarChart
                points={n.series[single.key]}
                unit={single.unit}
                label={`${single.title} por ${bucket(n.series[single.key]).unit}`}
                height={170}
              />
            ) : (
              <LineChart
                series={SERIES.map((s) => ({
                  key: s.key,
                  label: s.short,
                  points: n.series[s.key]
                }))}
                label={`Presenças, visitas e interesse por ${bucket(n.series.attendances).unit}`}
                height={170}
              />
            )}
          </section>

          <div className="hd-num-pair">
            <section className="hd-card" aria-labelledby="funil-h">
              <div>
                <h2 id="funil-h" className="hd-num-title">
                  Bares: do cadastro ao pagamento
                </h2>
                <p className="hd-num-sub">
                  quem se cadastrou nos últimos {period}
                </p>
              </div>
              <Funil funnel={n.funnel} />
            </section>

            <section className="hd-card" aria-labelledby="receita-h">
              <div>
                <h2 id="receita-h" className="hd-num-title">
                  Receita por mês
                </h2>
                <p className="hd-num-total">
                  <b>{brl.format(n.revenue.monthly)}</b> por mês hoje ·{' '}
                  {num.format(n.revenue.card)} cartão ·{' '}
                  {num.format(n.revenue.pix)} Pix ·{' '}
                  {n.revenue.appStore
                    ? `${num.format(n.revenue.appStore)} App Store · `
                    : null}
                  {num.format(n.revenue.annual)}{' '}
                  {n.revenue.annual === 1 ? 'anual' : 'anuais'}
                </p>
              </div>
              <HBars
                rows={n.revenue.byPlan.map((p) => ({
                  key: p.plan,
                  label: `${PLAN_NAMES[p.plan]} · ${num.format(p.count)} ${p.count === 1 ? 'bar' : 'bares'}`,
                  n: p.monthly
                }))}
              />
              <p className="hd-small" style={{ margin: 0 }}>
                Em reais por mês. Anual entra dividido por 12. Teste não conta.
              </p>
            </section>
          </div>

          <section className="hd-card" aria-labelledby="cidades-h">
            <h2 id="cidades-h" className="hd-num-title">
              Por cidade
            </h2>
            {n.cities.length ? (
              <div className="hd-table-wrap is-flat">
                <table className="hd-table hd-num-cities">
                  <thead>
                    <tr>
                      <th scope="col">Cidade</th>
                      <th scope="col">Torcedores</th>
                      <th scope="col">Bares</th>
                      <th scope="col">Jogos 30d</th>
                    </tr>
                  </thead>
                  <tbody>
                    {n.cities.map((c) => (
                      <tr key={`${c.name}|${c.uf}`}>
                        <td>
                          {c.name}
                          {c.uf ? `/${c.uf}` : ''}
                        </td>
                        <td className="hd-mono">{num.format(c.fans)}</td>
                        <td className="hd-mono">{num.format(c.bars)}</td>
                        <td className="hd-mono">{num.format(c.games)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="hd-small">Nenhuma cidade ainda.</p>
            )}
          </section>

          <p className="hd-small" style={{ margin: 0 }}>
            Cada número sai do banco (contas, presenças, códigos validados,
            cliques nos bares, assinaturas), sem estimativa.
          </p>
        </div>
      )}
    </div>
  )
}

function Funil({ funnel }: { funnel: Numeros['funnel'] }) {
  const steps = [
    { key: 'created', label: 'Criaram o bar', n: funnel.created },
    { key: 'live', label: 'Foram ao ar', n: funnel.live },
    { key: 'published', label: 'Publicaram um jogo', n: funnel.published },
    { key: 'chosePlan', label: 'Escolheram o plano', n: funnel.chosePlan },
    { key: 'paying', label: 'Pagando', n: funnel.paying }
  ]
  const top = Math.max(1, funnel.created)
  return (
    <ol className="hd-funil">
      {steps.map((s, i) => (
        <li key={s.key}>
          <span>{s.label}</span>
          <span className="track" aria-hidden="true">
            {s.n > 0 ? (
              <span style={{ width: `${(s.n / top) * 100}%` }} />
            ) : null}
          </span>
          <span className="hd-mono">{num.format(s.n)}</span>
          <span className="hd-mono pct">
            {i ? pct(s.n, steps[i - 1]?.n ?? 0) : ''}
          </span>
        </li>
      ))}
    </ol>
  )
}
