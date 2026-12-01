import { db, eq, sql } from '@findsports_oficial/db'
import { barPath } from '@findsports_oficial/db/bar-slug'
import { bar } from '@findsports_oficial/db/schema/platform'
import { shareLink } from '@findsports_oficial/db/schema/share'
import {
  DEFAULT_SHARE_CARD,
  parseShareCardQuery,
  type ShareCardOptions,
  shareCardImagePath
} from '@findsports_oficial/db/share-card'
import { env } from '@findsports_oficial/env/server'

import { readShareCard } from './data'
import { renderShareCard } from './render'

/** Dez minutos: a contagem de quem vai muda, o resto do cartão não. */
const MAX_AGE = 600

type EdgeCache = {
  match: (request: Request) => Promise<Response | undefined>
  put: (request: Request, response: unknown) => Promise<void>
}

function edgeCache(): EdgeCache | null {
  const caches = (globalThis as { caches?: { default?: EdgeCache } }).caches
  return caches?.default ?? null
}

/**
 * `GET /api/share/card.png?e=<jogo>&k=…`: o cartão em PNG. Aberto, sem
 * sessão: mostra o que a página pública do bar já mostra, e as escolhas são
 * listas fechadas (`share-card.ts`). Jogo fora do ar é 404.
 */
export async function shareCardResponse(request: Request) {
  const cache = edgeCache()
  const cached = await cache?.match(request)
  if (cached) return cached

  const { eventId, format, options } = parseShareCardQuery(
    new URL(request.url).searchParams
  )
  if (!eventId) return new Response('Not found', { status: 404 })
  const card = await readShareCard(eventId, options)
  if (!card) return new Response('Not found', { status: 404 })
  const png = await renderShareCard(card.data, options, format)
  const response = new Response(png as unknown as ArrayBuffer, {
    headers: {
      'content-type': 'image/png',
      'cache-control': `public, max-age=${MAX_AGE}`
    }
  })
  await cache?.put(request, response.clone())
  return response
}

/** Endereço relativo: atrás de um túnel, a origem que o servidor vê não é a do navegador. */
function redirectTo(path: string) {
  return new Response(null, { status: 302, headers: { location: path } })
}

/** Robôs de prévia de link: abrem o link, mas não contam como gente. */
const PREVIEW_BOT =
  /bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|twitter|linkedin|embedly|skype|vkshare|pinterest/i

export async function readShareLink(code: string) {
  if (!/^[A-Z0-9]{7}$/.test(code)) return null
  const row = await db.query.shareLink.findFirst({
    where: eq(shareLink.id, code)
  })
  if (!row) return null
  const options: ShareCardOptions = {
    kind: row.kind,
    palette: row.palette,
    font: row.font,
    call: row.call,
    role: row.role,
    photoId: row.photoId,
    showGoing: row.showGoing
  }
  return { ...row, options }
}

/**
 * `/j/<código>`: conta a abertura (gente, não robô de prévia) e leva à página
 * do bar com o jogo e o código do link, que dá à prévia o cartão escolhido.
 */
export async function shareLinkRedirect(code: string, request: Request) {
  const link = await readShareLink(code)
  if (!link) return redirectTo('/')
  const target = await db.query.bar.findFirst({
    where: eq(bar.id, link.barId),
    columns: { id: true, name: true, neighborhood: true }
  })
  if (!target) return redirectTo('/')
  if (!PREVIEW_BOT.test(request.headers.get('user-agent') ?? '')) {
    await db
      .update(shareLink)
      .set({ opens: sql`${shareLink.opens} + 1` })
      .where(eq(shareLink.id, link.id))
  }
  const query = new URLSearchParams({ jogo: link.eventId, ref: link.id })
  return redirectTo(`${barPath(target)}?${query.toString()}`)
}

/**
 * A prévia do link de um jogo na página do bar (`?jogo=`, e `?ref=` do link
 * curto): o cartão em 1200×630, com as escolhas de quem mandou, e o texto do
 * jogo. `null` quando o jogo não é deste bar ou já não está no ar.
 */
export async function readSharePreview(
  barId: string,
  eventId: string,
  ref: string | undefined
) {
  const link = ref ? await readShareLink(ref.toUpperCase()) : null
  const options: ShareCardOptions =
    link && link.eventId === eventId
      ? link.options
      : { ...DEFAULT_SHARE_CARD, role: 'bar' }
  const card = await readShareCard(eventId, options, { withPhoto: false })
  if (!card || card.barId !== barId) return null
  const { data } = card
  const game = data.sides ? `${data.sides[0]} × ${data.sides[1]}` : data.title
  const when = (
    data.whenLong.charAt(0).toLowerCase() + data.whenLong.slice(1)
  ).replace(', às', ' às')
  const going =
    data.going && data.going > 1 ? ` ${data.going} pessoas vão.` : ''
  const origin = env.PUBLIC_APP_URL ?? env.BETTER_AUTH_URL
  return {
    image: new URL(
      shareCardImagePath(eventId, options, 'og'),
      origin
    ).toString(),
    title:
      options.role === 'fan'
        ? `Vou ver ${game} no ${data.barName}`
        : `${game} ${when} no ${data.barName}`,
    description: `${data.whenLong}, ${data.onBigScreen ? 'no telão, ' : ''}${data.neighborhood}.${going} Marque presença na Onside.`
  }
}
