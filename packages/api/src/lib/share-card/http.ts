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
import { renderPoster, renderShareCard } from './render'
import { buildWeekPoster, type WeekPosterFormat, weekTitle } from './week'
import { readWeekPoster } from './week-data'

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

/** A imagem de `render`, guardada na borda pelo endereço inteiro. */
async function pngResponse(
  request: Request,
  render: () => Promise<Uint8Array | null>
) {
  const cache = edgeCache()
  const cached = await cache?.match(request)
  if (cached) return cached
  const png = await render()
  if (!png) return new Response('Not found', { status: 404 })
  const response = new Response(png as unknown as ArrayBuffer, {
    headers: {
      'content-type': 'image/png',
      'cache-control': `public, max-age=${MAX_AGE}`
    }
  })
  await cache?.put(request, response.clone())
  return response
}

/**
 * `GET /api/share/card.png?e=<jogo>&k=…`: o cartão em PNG. Aberto, sem
 * sessão: mostra o que a página pública do bar já mostra, e as escolhas são
 * listas fechadas (`share-card.ts`). Jogo fora do ar é 404.
 */
export function shareCardResponse(request: Request) {
  const { eventId, format, options } = parseShareCardQuery(
    new URL(request.url).searchParams
  )
  return pngResponse(request, async () => {
    const card = eventId ? await readShareCard(eventId, options) : null
    return card && renderShareCard(card.data, options, format)
  })
}

/**
 * `GET /api/share/week.png?b=<bar>&fmt=story|feed|og`: o cartaz da semana.
 * Aberto como o do jogo. O painel põe um `v=` que muda com os jogos, para a
 * imagem baixada não vir da borda com a semana de dez minutos atrás.
 */
export function weekPosterResponse(request: Request) {
  const query = new URL(request.url).searchParams
  const asked = query.get('fmt')
  const format: WeekPosterFormat =
    asked === 'feed' || asked === 'og' ? asked : 'story'
  return pngResponse(request, async () => {
    const data = await readWeekPoster(query.get('b')?.slice(0, 64) ?? '')
    return data && renderPoster((m) => buildWeekPoster(data, format, m))
  })
}

/** A prévia do link do cartaz da semana (`/bar/…?ref=semana`). */
export async function readWeekPreview(barId: string) {
  const data = await readWeekPoster(barId)
  if (!data) return null
  const image = new URL(
    `/api/share/week.png?b=${barId}&fmt=og`,
    env.PUBLIC_APP_URL ?? env.BETTER_AUTH_URL
  )
  const names = data.games.slice(0, 3).map((game) => game.title)
  return {
    image: image.toString(),
    title: `${weekTitle(data.games)} no ${data.barName}`,
    description: names.length
      ? `${names.join(', ')}${data.games.length > 3 ? ' e mais' : ''}. Marque presença na Onside.`
      : 'Veja os jogos que o bar vai passar.'
  }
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
