/**
 * Largura de um texto numa fonte TrueType, pelas tabelas da própria fonte
 * (`cmap` formato 4 e `hmtx`): é o que faz o nome do time caber no cartão
 * com a letra no maior tamanho possível. Sem kerning: a margem de quem chama
 * cobre a diferença (no Anton, alguns por cento).
 */

export type FontMetrics = {
  /** Largura em em (1 = o tamanho da fonte) de cada caractere. */
  advance: (char: string) => number
}

/**
 * O que as três fontes do cartaz desenham. `µ` e `ÿ` ficam de fora porque a
 * maiúscula deles não está nelas.
 */
const DRAWN =
  /[\u0020-\u007e\u00a0-\u00ac\u00ae-\u00b4\u00b6-\u00feıŒœ–—‘’‚“”„•…‹›€™]/
/** Letras riscadas, que não se separam em letra e acento. */
const STRUCK: Record<string, string> = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D' }

/**
 * O texto só com letra que as fontes do cartaz têm: o acento que elas não
 * conhecem cai ("Świątek" vira "Swiatek") e o emoji sai. Sem isto a imagem
 * traz um quadrado vazio no lugar.
 */
export function printable(text: string) {
  return [...text.normalize('NFC').replace(/\s+/g, ' ')]
    .map((char) => {
      if (DRAWN.test(char)) return char
      const plain = STRUCK[char] ?? char.normalize('NFD').charAt(0)
      return DRAWN.test(plain) ? plain : ''
    })
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
}

export function readFontMetrics(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const tables = new Map<string, number>()
  const count = view.getUint16(4)
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16
    const tag = String.fromCharCode(
      data[at] ?? 0,
      data[at + 1] ?? 0,
      data[at + 2] ?? 0,
      data[at + 3] ?? 0
    )
    tables.set(tag, view.getUint32(at + 8))
  }
  const table = (tag: string) => {
    const at = tables.get(tag)
    if (at === undefined) throw new Error(`Fonte sem a tabela ${tag}`)
    return at
  }

  const unitsPerEm = view.getUint16(table('head') + 18)
  const hmetrics = view.getUint16(table('hhea') + 34)
  const hmtx = table('hmtx')
  const advanceOf = (glyph: number) =>
    view.getUint16(hmtx + Math.min(glyph, hmetrics - 1) * 4) / unitsPerEm

  // O subtítulo Unicode BMP (plataforma 3, codificação 1), formato 4.
  const cmap = table('cmap')
  let sub = -1
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const at = cmap + 4 + i * 8
    if (view.getUint16(at) === 3 && view.getUint16(at + 2) === 1) {
      sub = cmap + view.getUint32(at + 4)
    }
  }
  if (sub < 0 || view.getUint16(sub) !== 4) {
    throw new Error('Fonte sem cmap Unicode formato 4')
  }
  const segments = view.getUint16(sub + 6) / 2
  const ends = sub + 14
  const starts = ends + segments * 2 + 2
  const deltas = starts + segments * 2
  const offsets = deltas + segments * 2

  const glyphOf = (code: number) => {
    for (let s = 0; s < segments; s++) {
      if (view.getUint16(ends + s * 2) < code) continue
      const start = view.getUint16(starts + s * 2)
      if (start > code) return 0
      const delta = view.getInt16(deltas + s * 2)
      const rangeOffset = view.getUint16(offsets + s * 2)
      if (rangeOffset === 0) return (code + delta) & 0xffff
      const at = offsets + s * 2 + rangeOffset + (code - start) * 2
      const glyph = view.getUint16(at)
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff
    }
    return 0
  }

  const cache = new Map<string, number>()
  const fallback = advanceOf(glyphOf('M'.charCodeAt(0)))
  return {
    /** A fonte tem a letra; sem ela a imagem sai com um quadrado vazio. */
    has: (char: string) => glyphOf(char.codePointAt(0) ?? 0) !== 0,
    advance(char: string) {
      const hit = cache.get(char)
      if (hit !== undefined) return hit
      const glyph = glyphOf(char.codePointAt(0) ?? 0)
      const width = glyph === 0 ? fallback : advanceOf(glyph)
      cache.set(char, width)
      return width
    }
  }
}

/** Largura do texto em px no tamanho `size`, com o `letterSpacing` em em. */
export function textWidth(
  metrics: FontMetrics,
  text: string,
  size: number,
  letterSpacing = 0
) {
  let em = 0
  for (const char of text) em += metrics.advance(char) + letterSpacing
  return em * size
}

/**
 * O maior tamanho, até `max`, em que o texto cabe numa linha de `width` px.
 * `min` é o piso: abaixo dele o texto quebra (quem chama decide).
 */
export function fitSize(
  metrics: FontMetrics,
  text: string,
  width: number,
  max: number,
  { letterSpacing = 0, min = 10 } = {}
) {
  const atOne = textWidth(metrics, text, 1, letterSpacing)
  if (atOne <= 0) return max
  return Math.max(min, Math.min(max, Math.floor((width * 0.97) / atOne)))
}

/** Quebra em linhas de no máximo `width` px no tamanho `size`, palavra a palavra. */
export function wrapLines(
  metrics: FontMetrics,
  text: string,
  width: number,
  size: number
) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (line && textWidth(metrics, next, size) > width * 0.97) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

/**
 * O maior tamanho, de `max` a `min`, em que o texto cabe em até `maxLines`
 * linhas sem nenhuma palavra passar da largura, e em `height` px somando as
 * linhas. O que não couber nem no piso termina em "…".
 */
export function fitLines(
  metrics: FontMetrics,
  text: string,
  width: number,
  {
    max,
    min,
    maxLines,
    height = Number.POSITIVE_INFINITY
  }: { max: number; min: number; maxLines: number; height?: number }
) {
  for (let size = max; size > min; size--) {
    const lines = wrapLines(metrics, text, width, size)
    const fits = lines.every((l) => textWidth(metrics, l, size) <= width * 0.97)
    if (fits && lines.length <= maxLines && lines.length * size <= height)
      return { size, lines }
  }
  const lines = wrapLines(metrics, text, width, min)
  if (lines.length > maxLines) {
    lines.length = maxLines
    // A última palavra dá o lugar das reticências.
    lines[maxLines - 1] = `${lines[maxLines - 1]?.replace(/\s+\S+$/, '')}…`
  }
  return { size: min, lines }
}
