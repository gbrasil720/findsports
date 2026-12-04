import { useState } from 'react'

export type DayPoint = { day: string; n: number }

const num = new Intl.NumberFormat('pt-BR')

/** "22/11" de "2026-11-22". */
const short = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

/** "dom, 22/11", lido como dia de calendário (sem fuso). */
function longDay(day: string) {
  const weekday = new Date(`${day}T12:00:00Z`)
    .toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' })
    .replace('.', '')
  return `${weekday}, ${short(day)}`
}

/**
 * Mais de 120 dias viram semanas (a barra de um dia some na tela), contadas
 * de trás para frente: a última termina hoje, e só a primeira pode ser
 * menor. A semana leva o dia em que começa.
 */
export function bucket(points: DayPoint[]) {
  if (points.length <= 120) return { points, unit: 'dia' as const }
  const weeks: DayPoint[] = []
  for (let end = points.length; end > 0; end -= 7) {
    const slice = points.slice(Math.max(0, end - 7), end)
    weeks.unshift({
      day: slice[0]?.day ?? '',
      n: slice.reduce((sum, p) => sum + p.n, 0)
    })
  }
  return { points: weeks, unit: 'semana' as const }
}

/** Topo do eixo: 1, 2 ou 5 vezes uma potência de 10, acima do maior valor. */
export function niceMax(max: number) {
  if (max <= 0) return 4
  const pow = 10 ** Math.floor(Math.log10(max))
  return ([1, 2, 5, 10].find((m) => m * pow >= max) ?? 10) * pow
}

/**
 * Barras por dia, uma série só (o título diz o que é, sem legenda). Passar
 * o ponteiro, ou as setas com o gráfico em foco, mostra o dia e o número; a
 * barra da vez fica em tinta. O leitor de tela tem a tabela.
 */
export function BarChart({
  points: raw,
  unit: noun,
  height = 160,
  label,
  format = (n) => num.format(n),
  tip
}: {
  points: DayPoint[]
  /** "torcedores", para a dica: "17 torcedores". */
  unit: string
  height?: number
  /** Nome do gráfico para o leitor de tela. */
  label: string
  /** Como o número sai no eixo e na dica (padrão: inteiro). */
  format?: (n: number) => string
  /** O número da dica inteiro, com a unidade ("US$ 0,55"). */
  tip?: (n: number) => string
}) {
  const { points, unit } = bucket(raw)
  const [hover, setHover] = useState<number | null>(null)
  const top = niceMax(Math.max(...points.map((p) => p.n)))
  const ticks = [top, top / 2, 0]
  const current = hover === null ? null : points[hover]
  const total = points.reduce((sum, p) => sum + p.n, 0)
  const labelEvery = Math.max(1, Math.ceil(points.length / 5))

  return (
    <figure className="hd-chart" style={{ height: height + 22 }}>
      <figcaption className="hd-sr">
        {label}: {format(total)} no período
      </figcaption>
      <table className="hd-sr">
        <thead>
          <tr>
            <th scope="col">{unit === 'semana' ? 'Semana de' : 'Dia'}</th>
            <th scope="col">{noun}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.day}>
              <th scope="row">{longDay(p.day)}</th>
              <td>{num.format(p.n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hd-chart-axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t}>{format(t)}</span>
        ))}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: o fieldset não é um gráfico */}
      <div
        className="hd-chart-plot"
        style={{ height }}
        role="group"
        aria-label={`${label}: use as setas para ver cada ${unit}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: em foco, as setas leem os valores
        tabIndex={0}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(points.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
          if (e.key === 'Home') setHover(0)
          else if (e.key === 'End') setHover(points.length - 1)
          else if (step)
            setHover((h) =>
              Math.min(points.length - 1, Math.max(0, (h ?? 0) + step))
            )
          else return
          e.preventDefault()
        }}
      >
        {ticks.map((t) => (
          <i
            key={t}
            className="hd-chart-grid"
            style={{ bottom: `${(t / top) * 100}%` }}
          />
        ))}
        {points.map((p, i) => (
          <span
            key={p.day}
            className="hd-chart-col"
            data-on={hover === i || undefined}
            onPointerEnter={() => setHover(i)}
          >
            {p.n > 0 ? (
              <span
                className="hd-chart-bar"
                style={{ height: `${(p.n / top) * 100}%` }}
              />
            ) : null}
          </span>
        ))}
        {current && hover !== null ? (
          <span
            className="hd-chart-tip"
            role="status"
            style={{
              left: `${((hover + 0.5) / points.length) * 100}%`,
              bottom: `calc(${(current.n / top) * 100}% + 8px)`
            }}
          >
            <span>
              {unit === 'semana'
                ? `semana de ${short(current.day)}`
                : longDay(current.day)}
            </span>
            <b>{tip ? tip(current.n) : `${format(current.n)} ${noun}`}</b>
          </span>
        ) : null}
      </div>
      <div className="hd-chart-x" aria-hidden="true">
        {points.map((p, i) => (
          <span key={p.day}>
            {i === points.length - 1
              ? unit === 'dia'
                ? 'hoje'
                : `${short(p.day)}–hoje`
              : i % labelEvery === 0 && i < points.length - labelEvery / 2
                ? short(p.day)
                : ''}
          </span>
        ))}
      </div>
    </figure>
  )
}

/** Linha fina dos números do topo, com o ponto no último valor. */
export function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const w = 72
  const h = 28
  const min = Math.min(...values)
  const max = Math.max(...values)
  const y = (v: number) =>
    max === min ? h / 2 : h - 3 - ((v - min) / (max - min)) * (h - 6)
  const x = (i: number) => (i / (values.length - 1)) * (w - 4) + 1
  const d = values
    .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join(' ')
  const last = values.length - 1
  return (
    <svg
      className="hd-spark-line"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle
        cx={x(last)}
        cy={y(values[last] ?? 0)}
        r="2.5"
        fill="currentColor"
      />
    </svg>
  )
}

/** Barras deitadas com o nome em cima e o número à direita. */
export function HBars({
  rows
}: {
  rows: ReadonlyArray<{ key: string; label: string; n: number; note?: string }>
}) {
  const max = Math.max(1, ...rows.map((r) => r.n))
  return (
    <ul className="hd-hbars">
      {rows.map((r) => (
        <li key={r.key}>
          <span className="lbl">{r.label}</span>
          <span className="hd-mono">{num.format(r.n)}</span>
          <span className="track" aria-hidden="true">
            <span style={{ width: `${(r.n / max) * 100}%` }} />
          </span>
          {r.note ? <span className="note">{r.note}</span> : null}
        </li>
      ))}
    </ul>
  )
}
