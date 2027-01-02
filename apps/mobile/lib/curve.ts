type Pt = [number, number]

/*
 * A curva redonda dos gráficos do painel web (`apps/web/src/components/painel/
 * curva.ts`, `smooth`): Catmull-Rom com os pontos de controle presos acima do
 * `floor` (o y da base no SVG, que cresce para baixo), para a curva não
 * afundar abaixo do zero. Cópia de propósito: o app não importa do web.
 */
export function smooth(points: Pt[], floor: number): string {
  const [first] = points
  if (!first) return ''
  const cap = (y: number) => Math.min(floor, y)
  const t = 0.18
  const f = (v: number) => v.toFixed(1)
  let d = `M${f(first[0])} ${f(first[1])}`
  points.slice(0, -1).forEach((p1, i) => {
    const p0 = points[i - 1] ?? p1
    const p2 = points[i + 1] as Pt
    const p3 = points[i + 2] ?? p2
    const c1: Pt = [
      p1[0] + (p2[0] - p0[0]) * t,
      cap(p1[1] + (p2[1] - p0[1]) * t)
    ]
    const c2: Pt = [
      p2[0] - (p3[0] - p1[0]) * t,
      cap(p2[1] - (p3[1] - p1[1]) * t)
    ]
    d += ` C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`
  })
  return d
}

/** Soma séries diárias pela data (perfil + contatos, como o Hoje do web). */
export function sumDaily(series: { date: string; value: number }[][]) {
  const byDate = new Map<string, number>()
  for (const points of series)
    for (const point of points)
      byDate.set(point.date, (byDate.get(point.date) ?? 0) + point.value)
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, value]) => value)
}
