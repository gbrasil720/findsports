/**
 * As escolhas do cartão de compartilhar um jogo: servidor, web e app usam esta
 * lista. Sem imports, como `game-title.ts`.
 *
 * A chamada da faixa é sempre uma destas frases, nunca texto livre: no texto
 * livre o bar escreveria uma promoção, e promoção no cartão só sai da oferta
 * da casa do Elite (o cartão `oferta`).
 */

export const SHARE_CARD_KINDS = ['jogo', 'bar', 'oferta'] as const
export type ShareCardKind = (typeof SHARE_CARD_KINDS)[number]

export const SHARE_CARD_PALETTES = ['noite', 'dia', 'foto'] as const
export type ShareCardPalette = (typeof SHARE_CARD_PALETTES)[number]

export const SHARE_CARD_FONTS = ['anton', 'archivo', 'mono'] as const
export type ShareCardFont = (typeof SHARE_CARD_FONTS)[number]

/** Feed 4:5 (1080×1350), story 9:16 (1080×1920), prévia do link (1200×630). */
export const SHARE_CARD_FORMATS = ['feed', 'story', 'og'] as const
export type ShareCardFormat = (typeof SHARE_CARD_FORMATS)[number]

export const SHARE_CARD_ROLES = ['bar', 'fan'] as const
export type ShareCardRole = (typeof SHARE_CARD_ROLES)[number]

export const SHARE_CARD_CALLS: Record<ShareCardRole, readonly string[]> = {
  bar: [
    'Telão e som ligados',
    'Hoje tem jogo aqui',
    'Chama a galera',
    'Vem ver com a gente'
  ],
  fan: ['Eu vou. Bora?', 'Quem cola?', 'Partiu ver junto', 'Tô dentro. E você?']
}

/**
 * As chamadas (índices) que valem para este jogo. O cartaz fala em nome do
 * bar: "Telão e som ligados" só com os dois, "Hoje tem jogo aqui" só no dia
 * (`when` é o do cartaz, "Hoje · 21:30"). As outras não afirmam nada.
 */
export function validShareCalls(
  role: ShareCardRole,
  game: { when: string; onBigScreen: boolean; withSound: boolean }
): number[] {
  const holds = (call: number) =>
    role === 'fan' ||
    (call === 0
      ? game.onBigScreen && game.withSound
      : call !== 1 || game.when.startsWith('Hoje'))
  return SHARE_CARD_CALLS[role].flatMap((_, call) =>
    holds(call) ? [call] : []
  )
}

export const SHARE_CARD_SIZE: Record<
  ShareCardFormat,
  { width: number; height: number }
> = {
  feed: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
  og: { width: 1200, height: 630 }
}

export type ShareCardOptions = {
  kind: ShareCardKind
  palette: ShareCardPalette
  font: ShareCardFont
  /** Índice em `SHARE_CARD_CALLS[role]`. */
  call: number
  role: ShareCardRole
  /** Foto aprovada da galeria do bar; `null` usa a capa. */
  photoId: string | null
  showGoing: boolean
}

export const DEFAULT_SHARE_CARD: Omit<ShareCardOptions, 'role'> = {
  kind: 'jogo',
  palette: 'noite',
  font: 'anton',
  call: 0,
  photoId: null,
  showGoing: true
}

/** O endereço da imagem do cartão, relativo à origem, com as escolhas. */
export function shareCardImagePath(
  eventId: string,
  options: ShareCardOptions,
  format: ShareCardFormat
) {
  const query = new URLSearchParams({
    e: eventId,
    k: options.kind,
    p: options.palette,
    f: options.font,
    c: String(options.call),
    r: options.role,
    g: options.showGoing ? '1' : '0',
    fmt: format
  })
  if (options.photoId) query.set('ph', options.photoId)
  return `/api/share/card.png?${query.toString()}`
}

function pick<T extends string>(
  list: readonly T[],
  value: string | null,
  fallback: T
) {
  return list.includes(value as T) ? (value as T) : fallback
}

/** Lê as escolhas de uma URL de imagem; valor fora da lista vira o padrão. */
export function parseShareCardQuery(query: URLSearchParams) {
  const role = pick(SHARE_CARD_ROLES, query.get('r'), 'bar')
  const call = Number(query.get('c'))
  const options: ShareCardOptions = {
    kind: pick(SHARE_CARD_KINDS, query.get('k'), 'jogo'),
    palette: pick(SHARE_CARD_PALETTES, query.get('p'), 'noite'),
    font: pick(SHARE_CARD_FONTS, query.get('f'), 'anton'),
    call:
      Number.isInteger(call) &&
      call >= 0 &&
      call < SHARE_CARD_CALLS[role].length
        ? call
        : 0,
    role,
    photoId: query.get('ph') || null,
    showGoing: query.get('g') !== '0'
  }
  return {
    eventId: query.get('e') ?? '',
    format: pick(SHARE_CARD_FORMATS, query.get('fmt'), 'feed'),
    options
  }
}
