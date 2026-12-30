import { and, asc, db, eq, gte, isNotNull, lt } from '@findsports_oficial/db'
import {
  brasiliaDay,
  brasiliaDayStart,
  DEFAULT_EVENT_DURATION_MS,
  hasEventEnded
} from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import { bar, event } from '@findsports_oficial/db/schema/platform'
import { getPublicAppUrl } from '@findsports_oficial/env/server'

import { bolacha } from '../bolacha'
import { byMatchOrder } from '../game-participants'
import { posterUrl, WEEK_DAYS, type WeekPosterData } from './week'

/** O cartaz da semana de um bar no ar; `null` fora do ar. */
export async function readWeekPoster(
  barId: string,
  now = new Date()
): Promise<WeekPosterData | null> {
  const row = await db.query.bar.findFirst({
    where: and(eq(bar.id, barId), eq(bar.isActive, true)),
    columns: { id: true, name: true }
  })
  if (!row) return null
  const games = await db.query.event.findMany({
    where: and(
      eq(event.barId, barId),
      isNotNull(event.publishedAt),
      gte(event.startsAt, new Date(now.getTime() - DEFAULT_EVENT_DURATION_MS)),
      lt(event.startsAt, brasiliaDayStart(brasiliaDay(now, WEEK_DAYS)))
    ),
    columns: {
      startsAt: true,
      endsAt: true,
      championship: true,
      participantFreeText: true
    },
    with: {
      participants: {
        with: { team: { columns: { name: true, catalogKey: true } } },
        orderBy: byMatchOrder
      }
    },
    orderBy: asc(event.startsAt)
  })
  return {
    barName: row.name,
    url: posterUrl(getPublicAppUrl(), row.id),
    games: games
      .filter((game) => !hasEventEnded(game, now))
      .map((game) => ({
        startsAt: game.startsAt,
        championship: game.championship,
        title: gameTitle(game),
        bolacha: bolacha(game.participants.map((p) => p.team.catalogKey))
      }))
  }
}
