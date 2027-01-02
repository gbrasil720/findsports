/*
 * A torcida e a bolacha, em SVG de texto: o cartaz (satori) as usa como
 * imagem, e o painel do bar as põe direto na página, com as cores do tema.
 * Puro e sem imports: servidor e navegador desenham igual.
 */

/** Os braços, por pose. */
const ARMS = [
  'M4 32L-1 21L2 7M20 32L25 21L22 7',
  'M20 32L26 22L23 6',
  'M4 32L0 19L1 8M20 32L24 19L23 8',
  'M4 32L-2 23L0 9',
  'M20 32L25 23L21 10',
  '',
  'M4 32L-1 21L2 7M20 32L25 21L22 7',
  'M20 32L26 21L24 5'
]
const HAIR = [
  '',
  '<circle cx="12" cy="13.5" r="8"/>',
  '<path d="M5 14a7 7 0 0 1 14 0h4.5v2H5z"/>',
  '<circle cx="12" cy="6.5" r="3.2"/>',
  '<path d="M6.5 12l1-6.5q4.5-2 9 0l1 6.5 4 3.5q-9.5 3-19 0z"/>'
]
const POSES = [0, 3, 2, 1, 5, 4, 7, 6, 1, 3, 2, 0, 4, 5, 3, 6, 1]
const HEIGHTS = [0, -5, 3, -2, 5, 1, -4]
const TRUNK = '<path d="M1 120V34c0-8 5-10 9-11h4c4 1 9 3 9 11v86z"/>'

export type Crowd = {
  /** Quantos lugares, em quantas fileiras. */
  seats: number
  rows: number
  /** Quantos dos lugares já têm gente; o resto fica apagado. */
  present: number
  /** O último a chegar entra em destaque (classe `chegou`). */
  arrived?: boolean
  /** Largura do desenho, em unidades. */
  width: number
  /** Cores das camisas. */
  shirts: readonly string[]
  /** Quanto o meio da fileira sobe, como um morro. */
  hill?: number
  /** Troca quem aparece, para duas torcidas não saírem iguais. */
  shift?: number
  /** Espaço em cima para braço e bandeira; o desenho não é cortado ali. */
  headroom?: number
  ink: string
  paper: string
  /** Cor dos lugares vazios. */
  empty: string
  /** Cor de quem está nas fileiras de trás. */
  back: string
}

function person(
  k: number,
  x: number,
  y: number,
  scale: number,
  on: boolean,
  arrived: boolean,
  shirt: string,
  back: boolean,
  c: Crowd
) {
  const pose = POSES[k % 17] ?? 0
  const arms = on ? (ARMS[pose] ?? '') : ''
  const color = arrived ? '#e8320c' : on ? (back ? c.back : c.ink) : c.empty
  const body = on && !arrived && k % 3 === 1 ? shirt : color
  const head = `<circle cx="12" cy="15" r="6.3"/>${HAIR[(k * 7 + (k >> 2)) % 5]}`
  let hand = ''
  if (on && pose === 2)
    hand = `<path d="M-5 4q17 7 34 0v7q-17 7-34 0z" fill="${shirt}" stroke="${color}"/>`
  if (on && pose === 4)
    hand = `<path d="M17-2h9l-1 11h-7z" fill="#c9f135" stroke="${color}" stroke-width="1.2"/>`
  if (on && pose === 7)
    hand = `<path d="M24 12V-20" stroke="${color}" stroke-width="1.6"/><path d="M24-20q9-5 16 0t14 0v17q-8 5-14 0t-16 0z" fill="${shirt}" stroke="${color}"/>`
  const at = `translate(${x.toFixed(1)} ${(y + (HEIGHTS[k % 7] ?? 0)).toFixed(1)}) scale(${scale.toFixed(3)})`
  return `<g transform="${at}"><g${arrived ? ' class="chegou"' : ''} stroke-linecap="round" stroke-linejoin="round"><g fill="${c.paper}" stroke="${c.paper}" stroke-width="3">${TRUNK}${head}<path d="${arms}" fill="none" stroke-width="7.4"/></g><g fill="${body}">${TRUNK}<path d="${arms}" fill="none" stroke="${body}" stroke-width="4.4"/></g><g fill="${color}">${head}</g>${hand}</g></g>`
}

/** O desenho e a altura dele, nas unidades de `width`. */
export function crowdSvg(c: Crowd) {
  const columns = Math.ceil(c.seats / c.rows)
  const step = c.width / columns
  const scale = Math.max(0.9, Math.min(1.3, step / 22))
  const top = c.headroom ?? 0
  const height = Math.round(48 * scale) + (c.rows - 1) * 20 + top
  // A ordem de chegada espalha as pessoas em vez de encher da esquerda.
  const order = Array.from({ length: c.seats }, (_, i) => i).sort(
    (a, b) => ((a * 17 + 5) % c.seats) - ((b * 17 + 5) % c.seats) || a - b
  )
  const place = new Map(order.map((seat, turn) => [seat, turn]))
  let people = ''
  for (let i = 0; i < c.seats; i++) {
    const row = Math.floor(i / columns)
    const column = i % columns
    const turn = place.get(i) ?? 0
    people += person(
      i + (c.shift ?? 0),
      column * step + (row % 2 ? -step / 2 : 0) + (step - 24 * scale) / 2,
      top +
        row * 20 +
        8 -
        (c.hill ?? 0) * Math.sin((Math.PI * (column + 0.5)) / columns),
      scale,
      turn < c.present,
      Boolean(c.arrived) && turn === c.present - 1,
      c.shirts[i % c.shirts.length] ?? c.ink,
      row < c.rows - 1,
      c
    )
  }
  return {
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${height}" viewBox="0 0 ${c.width} ${height}" aria-hidden="true">${people}</svg>`
  }
}

const CURVE = 'M40 -4C62 18 18 58 40 84'

/** As cores dos dois lados do jogo, ou a pista (`lib/bolacha.ts`). */
type Colors =
  | { sides: [[string, string], [string, string]] }
  | { track: string }

/** A bolacha de chopp do jogo, 80×80. */
export function coasterSvg(colors: Colors) {
  const inner =
    'track' in colors
      ? `<rect width="80" height="80" fill="#12120f"/><path d="${colors.track}" transform="translate(19 19) scale(1.75)" fill="none" stroke="#c9f135" stroke-width="1.7" stroke-linejoin="round"/>`
      : `<rect width="80" height="80" fill="${colors.sides[0][0]}"/><path d="${CURVE}L84 84V-4z" fill="${colors.sides[1][0]}"/><g fill="none" stroke-width="5.5"><path d="${CURVE}" transform="translate(-2.7)" stroke="${colors.sides[0][1]}"/><path d="${CURVE}" transform="translate(2.7)" stroke="${colors.sides[1][1]}"/></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><defs><clipPath id="c"><circle cx="40" cy="40" r="40"/></clipPath></defs><g clip-path="url(#c)">${inner}</g><circle cx="40" cy="40" r="39.5" fill="none" stroke="#000" stroke-opacity=".17"/></svg>`
}

/** A cor que lembra o time numa camisa: a principal, salvo se for branca. */
export function shirtColor([main, stripe]: [string, string]) {
  return main === '#ffffff' ? stripe : main
}

export function svgSrc(svg: string) {
  return `data:image/svg+xml;base64,${btoa(svg)}`
}
