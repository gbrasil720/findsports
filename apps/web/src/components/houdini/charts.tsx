import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { type KeyboardEvent, useState } from 'react'

export type DayPoint = {
  day: string
  n: number
  /**
   * Só no `BarChart`: a parte da barra que já aconteceu (o resto sai
   * tracejado, como projeção). Sem ele, a barra é inteira sólida.
   */
  done?: number
}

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

/**
 * A dica perto da borda encosta nela em vez de sair do gráfico: centrada no
 * meio, presa à esquerda no primeiro quinto, à direita no último.
 */
export function tipShift(index: number, length: number) {
  const at = (index + 0.5) / length
  return at < 0.2 ? '0' : at > 0.8 ? '-100%' : '-50%'
}

/** Ponteiro e setas (Home, End) sobre as colunas do gráfico. */
function usePlotHover(length: number) {
  const [hover, setHover] = useState<number | null>(null)
  return {
    hover,
    setHover,
    plot: {
      // Em foco, as setas leem os valores.
      tabIndex: 0,
      onPointerLeave: () => setHover(null),
      onFocus: () => setHover(length - 1),
      onBlur: () => setHover(null),
      onKeyDown: (e: KeyboardEvent) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
        if (e.key === 'Home') setHover(0)
        else if (e.key === 'End') setHover(length - 1)
        else if (step)
          setHover((h) => Math.min(length - 1, Math.max(0, (h ?? 0) + step)))
        else return
        e.preventDefault()
      }
    }
  }
}

/**
 * A série chega a hoje (dia de Brasília)? Então o último ponto ainda não
 * acabou. Resposta guardada de ontem, numa aba aberta desde antes da
 * meia-noite, não chega.
 */
export function endsToday(points: DayPoint[], now = Date.now()) {
  return points.at(-1)?.day === brasiliaDay(now)
}

/**
 * O ponto que ainda não acabou (hoje, ou a semana de hoje): a dica diz "até
 * agora", e o gráfico o desenha tracejado.
 */
export function whenLabel(
  day: string,
  unit: 'dia' | 'semana',
  partial: boolean
) {
  if (unit === 'semana')
    return `semana de ${short(day)}${partial ? ', até agora' : ''}`
  return partial ? 'hoje, até agora' : longDay(day)
}

/** Rótulos do eixo de baixo: uns cinco, e o último diz até hoje. */
function XLabels({
  points,
  unit,
  live,
  name
}: {
  points: DayPoint[]
  unit: 'dia' | 'semana'
  /** A série chega a hoje: o último rótulo diz "hoje". */
  live: boolean
  /** Rótulo próprio de cada ponto (mês, semana): todos aparecem. */
  name?: (day: string) => string
}) {
  const every = Math.max(1, Math.ceil(points.length / 5))
  return (
    <div className="hd-chart-x" aria-hidden="true">
      {points.map((p, i) => (
        // Mais de 12 nomes não cabem no celular: lá fica um a cada três.
        <span
          key={p.day}
          data-thin={(name && points.length > 12 && i % 3 !== 0) || undefined}
        >
          {name
            ? name(p.day)
            : i === points.length - 1
              ? unit === 'dia'
                ? live
                  ? 'hoje'
                  : short(p.day)
                : live
                  ? `${short(p.day)}–hoje`
                  : short(p.day)
              : i % every === 0 && i < points.length - every / 2
                ? short(p.day)
                : ''}
        </span>
      ))}
    </div>
  )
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
  tip,
  name,
  marked,
  onPick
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
  /** Pontos que não são dias (mês, semana): o nome de cada um. */
  name?: (day: string) => string
  /** O ponto em destaque (o mês escolhido), em tinta sem o ponteiro. */
  marked?: string
  /** Tocar numa coluna escolhe o ponto (a tabela ao lado faz o mesmo no teclado). */
  onPick?: (day: string) => void
}) {
  const { points, unit } = name
    ? { points: raw, unit: 'dia' as const }
    : bucket(raw)
  const live = !name && endsToday(raw)
  const { hover, setHover, plot } = usePlotHover(points.length)
  const top = niceMax(Math.max(...points.map((p) => p.n)))
  const ticks = [top, top / 2, 0]
  const current = hover === null ? null : points[hover]
  const total = points.reduce((sum, p) => sum + p.n, 0)

  return (
    <figure className="hd-chart" style={{ height: height + 22 }}>
      <figcaption className="hd-sr">
        {label}: {format(total)} no período
      </figcaption>
      <table className="hd-sr">
        <thead>
          <tr>
            <th scope="col">
              {name ? 'Período' : unit === 'semana' ? 'Semana de' : 'Dia'}
            </th>
            <th scope="col">{noun}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.day}>
              <th scope="row">{name ? name(p.day) : longDay(p.day)}</th>
              <td>{format(p.n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hd-chart-axis" style={{ height }} aria-hidden="true">
        <span className="sizer">{format(top)}</span>
        {ticks.map((t) => (
          <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
            {format(t)}
          </span>
        ))}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: o fieldset não é um gráfico */}
      <div
        className="hd-chart-plot"
        style={{ height }}
        role="group"
        aria-label={`${label}: use as setas para ver cada ${unit}`}
        {...plot}
        onClick={onPick && current ? () => onPick(current.day) : undefined}
        onKeyDown={(e) => {
          if (onPick && current && e.key === 'Enter') onPick(current.day)
          else plot.onKeyDown(e)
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
            data-on={
              hover === i || (hover === null && p.day === marked) || undefined
            }
            data-partial={(live && i === points.length - 1) || undefined}
            data-pick={onPick ? true : undefined}
            onPointerEnter={() => setHover(i)}
          >
            {p.n > 0 ? (
              <span
                className="hd-chart-bar"
                data-proj={(p.done !== undefined && p.done < p.n) || undefined}
                style={{ height: `${(p.n / top) * 100}%` }}
              >
                {p.done !== undefined && p.done > 0 && p.done < p.n ? (
                  <span
                    className="hd-chart-done"
                    style={{ height: `${(p.done / p.n) * 100}%` }}
                  />
                ) : null}
              </span>
            ) : null}
          </span>
        ))}
        {current && hover !== null ? (
          <span
            className="hd-chart-tip"
            role="status"
            style={{
              left: `${((hover + 0.5) / points.length) * 100}%`,
              bottom: `calc(${(current.n / top) * 100}% + 8px)`,
              transform: `translateX(${tipShift(hover, points.length)})`
            }}
          >
            <span>
              {name
                ? name(current.day)
                : whenLabel(
                    current.day,
                    unit,
                    live && hover === points.length - 1
                  )}
            </span>
            <b>{tip ? tip(current.n) : `${format(current.n)} ${noun}`}</b>
          </span>
        ) : null}
      </div>
      <XLabels points={points} unit={unit} live={live} name={name} />
    </figure>
  )
}

export type ChartSeries = {
  key: string
  /** "Torcedores", na legenda e na dica. */
  label: string
  points: DayPoint[]
}

/**
 * Até três séries juntas, uma linha cada, no mesmo eixo (todas contam
 * pessoas ou ações por dia). A cor segue a posição na lista, fixa: azul,
 * laranja, água. Mais de três não passam no daltonismo quando as linhas se
 * cruzam. A legenda tem nome e total, a dica tem o dia inteiro, e o leitor
 * de tela tem a tabela.
 */
export function LineChart({
  series: raw,
  height = 160,
  label
}: {
  series: ReadonlyArray<ChartSeries>
  height?: number
  label: string
}) {
  const series = raw.slice(0, 3).map((s) => ({ ...s, ...bucket(s.points) }))
  const unit = series[0]?.unit ?? 'dia'
  const days = series[0]?.points ?? []
  const live = endsToday(raw[0]?.points ?? [])
  const { hover, setHover, plot } = usePlotHover(days.length)
  const top = niceMax(
    Math.max(...series.flatMap((s) => s.points.map((p) => p.n)))
  )
  const ticks = [top, top / 2, 0]
  const x = (i: number) => ((i + 0.5) / days.length) * 100
  const y = (n: number) => 100 - (n / top) * 100
  const current = hover === null ? null : days[hover]

  return (
    <div className="hd-lines">
      <ul className="hd-chart-legend">
        {series.map((s, i) => (
          <li key={s.key} data-slot={i + 1}>
            <i aria-hidden="true" />
            {s.label}
            <b className="hd-mono">
              {num.format(s.points.reduce((sum, p) => sum + p.n, 0))}
            </b>
          </li>
        ))}
      </ul>
      <figure className="hd-chart" style={{ height: height + 22 }}>
        <figcaption className="hd-sr">{label}</figcaption>
        <table className="hd-sr">
          <thead>
            <tr>
              <th scope="col">{unit === 'semana' ? 'Semana de' : 'Dia'}</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d, i) => (
              <tr key={d.day}>
                <th scope="row">{longDay(d.day)}</th>
                {series.map((s) => (
                  <td key={s.key}>{num.format(s.points[i]?.n ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hd-chart-axis" style={{ height }} aria-hidden="true">
          <span className="sizer">{num.format(top)}</span>
          {ticks.map((t) => (
            <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
              {num.format(t)}
            </span>
          ))}
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: o fieldset não é um gráfico */}
        <div
          className="hd-chart-plot is-lines"
          style={{ height }}
          role="group"
          aria-label={`${label}: use as setas para ver cada ${unit}`}
          {...plot}
        >
          {ticks.map((t) => (
            <i
              key={t}
              className="hd-chart-grid"
              style={{ bottom: `${(t / top) * 100}%` }}
            />
          ))}
          {hover !== null ? (
            <i className="hd-chart-cross" style={{ left: `${x(hover)}%` }} />
          ) : null}
          <svg
            className="hd-chart-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {series.map((s, i) => {
              const xy = s.points.map(
                (p, j) => `${x(j).toFixed(2)},${y(p.n).toFixed(2)}`
              )
              // O último trecho chega a hoje, que ainda não acabou: tracejado.
              return (
                <g key={s.key} data-slot={i + 1}>
                  <polyline points={(live ? xy.slice(0, -1) : xy).join(' ')} />
                  {live ? (
                    <polyline
                      className="is-partial"
                      points={xy.slice(-2).join(' ')}
                    />
                  ) : null}
                </g>
              )
            })}
          </svg>
          {hover !== null
            ? series.map((s, i) => (
                <i
                  key={s.key}
                  className="hd-chart-dot"
                  data-slot={i + 1}
                  style={{
                    left: `${x(hover)}%`,
                    bottom: `${100 - y(s.points[hover]?.n ?? 0)}%`
                  }}
                />
              ))
            : null}
          {days.map((d, i) => (
            <span
              key={d.day}
              className="hd-chart-col"
              onPointerEnter={() => setHover(i)}
            />
          ))}
          {current && hover !== null ? (
            <span
              className="hd-chart-tip is-top"
              role="status"
              style={{
                left: `${x(hover)}%`,
                transform: `translateX(${tipShift(hover, days.length)})`
              }}
            >
              <span>
                {whenLabel(
                  current.day,
                  unit,
                  live && hover === days.length - 1
                )}
              </span>
              {series.map((s, i) => (
                <span key={s.key} className="row" data-slot={i + 1}>
                  <i aria-hidden="true" />
                  {s.label}
                  <b>{num.format(s.points[hover]?.n ?? 0)}</b>
                </span>
              ))}
            </span>
          ) : null}
        </div>
        <XLabels points={days} unit={unit} live={live} />
      </figure>
    </div>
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
