import { auth } from '@findsports_oficial/auth'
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

import { photoData, readShareCard } from './data'
import { renderPoster, renderShareCard } from './render'
import { buildWeekPoster, type WeekPosterFormat, weekTitle } from './week'
import { readWeekPoster } from './week-data'

/** Quanto a imagem de um conteúdo fica guardada. */
const MAX_AGE = 600

type EdgeCache = {
  match: (request: Request) => Promise<Response | undefined>
  put: (request: Request, response: unknown) => Promise<void>
}

function edgeCache(): EdgeCache | null {
  const caches = (globalThis as { caches?: { default?: EdgeCache } }).caches
  return caches?.default ?? null
}

/** O endereço, só nosso, da imagem de um conteúdo no cache da borda. */
async function contentKey(request: Request, content: unknown) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(content))
  )
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
  return new Request(new URL(`/api/share/cache/${hex}.png`, request.url).href)
}

/**
 * A imagem de `render`, guardada na borda pelo que ela mostra (`content`), não
 * pelo endereço: o bar mudou o horário, a imagem nova sai na hora, e um
 * parâmetro inventado na URL não faz desenhar de novo.
 */
export async function pngResponse(
  request: Request,
  content: unknown,
  render: () => Promise<Uint8Array>
) {
  const cache = edgeCache()
  const key = await contentKey(request, content)
  const cached = await cache?.match(key)
  // Cópia: a guardada vem com os headers travados, e o `start.ts` põe os dele.
  if (cached) return new Response(cached.body, cached)
  const response = new Response((await render()) as unknown as ArrayBuffer, {
    headers: {
      'content-type': 'image/png',
      'cache-control': `public, max-age=${MAX_AGE}`
    }
  })
  await cache?.put(key, response.clone())
  return response
}

const notFound = () => new Response('Not found', { status: 404 })

/**
 * `GET /api/share/card.png?e=<jogo>&k=…`: o cartão em PNG. Aberto: mostra o
 * que a página pública do bar já mostra, e as escolhas são listas fechadas
 * (`share-card.ts`). A sessão só serve para o dono levar quantos vão abaixo
 * do piso público (`readShareCard`). Jogo fora do ar é 404.
 */
export async function shareCardResponse(request: Request) {
  const { eventId, format, options } = parseShareCardQuery(
    new URL(request.url).searchParams
  )
  if (!eventId) return notFound()
  const session = request.headers.has('cookie')
    ? await auth.api.getSession({ headers: request.headers })
    : null
  const card = await readShareCard(eventId, options, {
    viewerId: session?.user.id ?? null
  })
  if (!card) return notFound()
  const { data, photoUrl } = card
  // A foto entra pelo endereço: um `ph=` que não é do bar cai na capa.
  const content = {
    data,
    photoUrl,
    format,
    options: { ...options, photoId: 0 }
  }
  return pngResponse(request, content, async () =>
    renderShareCard(
      { ...data, photo: await photoData(photoUrl) },
      options,
      format
    )
  )
}

/**
 * `GET /api/share/week.png?b=<bar>&fmt=story|feed|og`: o cartaz da semana.
 * Aberto como o do jogo.
 */
export async function weekPosterResponse(request: Request) {
  const query = new URL(request.url).searchParams
  const asked = query.get('fmt')
  const format: WeekPosterFormat =
    asked === 'feed' || asked === 'og' ? asked : 'story'
  const data = await readWeekPoster(query.get('b')?.slice(0, 64) ?? '')
  if (!data) return notFound()
  return pngResponse(request, { data, format }, () =>
    renderPoster((m) => buildWeekPoster(data, format, m))
  )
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
  // Sem jogo marcado o cartaz é o permanente: nada de "Tem jogo aqui".
  if (!names.length)
    return {
      image: image.toString(),
      title: `Veja o que vai passar no ${data.barName}`,
      description: 'Marque presença na Onside.'
    }
  return {
    image: image.toString(),
    title: `${weekTitle(data.games)} no ${data.barName}`,
    description: `${names.join(', ')}${data.games.length > 3 ? ' e mais' : ''}. Marque presença na Onside.`
  }
}

/** Endereço relativo: atrás de um túnel, a origem que o servidor vê não é a do navegador. */
function redirectTo(path: string) {
  return new Response(null, { status: 302, headers: { location: path } })
}

/**
 * Robôs de prévia de link: abrem o link, mas não contam como gente. Nome de
 * rede sozinho não entra: o navegador de dentro do Telegram, do X, do LinkedIn
 * e do Pinterest também se apresenta com ele, e ali é gente. Os robôs dessas
 * redes dizem "bot" ou "preview"; o do WhatsApp começa pelo nome.
 */
export const PREVIEW_BOT =
  /bot|crawl|spider|preview|facebookexternalhit|meta-external|^whatsapp|embedly|vkshare/i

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
  const card = await readShareCard(eventId, options)
  if (!card || card.barId !== barId) return null
  const { data } = card
  const game = data.sides ? `${data.sides[0]} × ${data.sides[1]}` : data.title
  const when = (
    data.whenLong.charAt(0).toLowerCase() + data.whenLong.slice(1)
  ).replace(', às', ' às')
  const going =
    options.showGoing && data.going ? ` ${data.going} pessoas vão.` : ''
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
