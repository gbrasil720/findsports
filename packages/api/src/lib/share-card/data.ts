import { db, eq } from '@findsports_oficial/db'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay,
  hasEventEnded
} from '@findsports_oficial/db/event-window'
import { event } from '@findsports_oficial/db/schema/platform'
import type { ShareCardOptions } from '@findsports_oficial/db/share-card'

import { readPublicBarPage } from '../public-bar-page'
import type { ShareCardData } from './card'

const WEEKDAY = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const WEEKDAY_LONG = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado'
]

function clock(at: Date) {
  return at.toLocaleTimeString('pt-BR', {
    timeZone: BRASILIA_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit'
  })
}

/** "Hoje · 21:30" e "Hoje, às 21:30"; fora de hoje e amanhã, o dia da semana e a data. */
export function shareWhen(startsAt: Date, now: Date) {
  const day = brasiliaDay(startsAt)
  const time = clock(startsAt)
  if (day === brasiliaDay(now))
    return { when: `Hoje · ${time}`, whenLong: `Hoje, às ${time}` }
  if (day === brasiliaDay(now, 1))
    return { when: `Amanhã · ${time}`, whenLong: `Amanhã, às ${time}` }
  const [, month, date] = day.split('-')
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  return {
    when: `${WEEKDAY[weekday]} ${date}/${month} · ${time}`,
    whenLong: `${WEEKDAY_LONG[weekday]}, ${date}/${month}, às ${time}`
  }
}

/**
 * A foto em `data:` para o satori, que não busca na rede e só lê JPEG e PNG.
 * WebP passa pela conversão de imagens da Cloudflare (`cf.image`), que só
 * existe no Worker; sem ela o cartão sai sem foto.
 */
async function photoData(url: string | null): Promise<string | null> {
  if (!url) return null
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(4000),
      // Ignorado fora do Worker.
      cf: { image: { format: 'jpeg', width: 1080, quality: 85 } }
    } as RequestInit)
    if (!response.ok) return null
    const type = response.headers.get('content-type')?.split(';')[0] ?? ''
    if (type !== 'image/jpeg' && type !== 'image/png') return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > 6_000_000) return null
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    return `data:${type};base64,${btoa(binary)}`
  } catch {
    return null
  }
}

/**
 * O que o cartão mostra de um jogo, lido como a página pública do bar: bar no
 * ar, jogo publicado e que não acabou. `null` em qualquer outro caso.
 */
export async function readShareCard(
  eventId: string,
  options: Pick<ShareCardOptions, 'photoId'>,
  { now = new Date(), withPhoto = true } = {}
) {
  const row = await db.query.event.findFirst({
    where: eq(event.id, eventId),
    columns: { barId: true }
  })
  if (!row) return null
  const page = await readPublicBarPage(row.barId, { now })
  if (!page || page.kind !== 'live') return null
  const bar = page.bar
  const game = bar.events.find((g) => g.id === eventId)
  if (!game || hasEventEnded(game, now)) return null

  const chosen = options.photoId
    ? bar.photos.find((photo) => photo.id === options.photoId)
    : undefined
  const photoUrl = chosen?.url ?? bar.photoUrl ?? bar.photos[0]?.url ?? null
  const [a, b] = game.teams
  const data: ShareCardData = {
    barName: bar.name,
    neighborhood: bar.neighborhood,
    address: bar.address,
    photo: withPhoto ? await photoData(photoUrl) : null,
    sides: game.teams.length === 2 && a && b ? [a, b] : null,
    title: game.title,
    championship: game.championship,
    ...shareWhen(game.startsAt, now),
    onBigScreen: game.onBigScreen,
    going: game.going,
    houseOffer: game.houseOffer
  }
  return {
    data,
    photoUrl,
    barId: bar.id,
    path: page.path,
    photos: bar.photos.map((photo) => ({ id: photo.id, url: photo.url })),
    game
  }
}
