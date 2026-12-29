import {
  and,
  db,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  type SQL,
  sql
} from '@findsports_oficial/db'
import { fold } from '@findsports_oficial/db/catalog/fold'
import { bar, event, team } from '@findsports_oficial/db/schema/platform'
import { weeklyGame } from '@findsports_oficial/db/schema/weekly-games'
import {
  findConflicts,
  type KnownGame,
  type Side,
  sidesOf
} from './game-conflicts'
import { gameTitle } from './game-participants'
import { matchTeams } from './weekly-games/match-teams'
import { withoutClubAffixes } from './weekly-games/merge'

/** Os times de um jogo de `event`, com id, na ordem do confronto. */
const eventSides = sql<{ id: string; name: string }[]>`COALESCE((
  SELECT json_agg(json_build_object('id', t.id, 'name', t.name) ORDER BY ep.position, t.name)
  FROM event_participants ep JOIN team t ON t.id = ep.team_id
  WHERE ep.event_id = ${event.id}
), '[]'::json)`

/** Liga cada nome solto ao time do catálogo, quando casa. */
export async function resolveSides(
  sportId: string,
  names: string[]
): Promise<Side[]> {
  const teams = await matchTeams(
    sportId,
    names.flatMap((name) => [name, withoutClubAffixes(name)])
  )
  return names.map((name) => ({
    id:
      (teams.get(fold(name)) ?? teams.get(withoutClubAffixes(name)))?.id ??
      null,
    name
  }))
}

/**
 * O que a Onside sabe dos jogos entre `from` e `to`: a lista da semana e, com
 * `bars`, os jogos publicados pelos bares (rascunho não). `extra` filtra os
 * dos bares.
 */
export async function readKnownGames(
  { from, to, sportId }: { from: Date; to?: Date; sportId?: string },
  { bars = true, extra }: { bars?: boolean; extra?: SQL } = {}
): Promise<KnownGame[]> {
  const [listed, published] = await Promise.all([
    db
      .select()
      .from(weeklyGame)
      .where(
        and(
          gte(weeklyGame.startsAt, from),
          to && lte(weeklyGame.startsAt, to),
          sportId ? sql`${weeklyGame.sportId} = ${sportId}` : undefined
        )
      ),
    bars
      ? db
          .select({
            id: event.id,
            barId: event.barId,
            sportId: event.sportId,
            championship: event.championship,
            startsAt: event.startsAt,
            participantFreeText: event.participantFreeText,
            title: gameTitle({
              id: sql`${event.id}`,
              participantFreeText: sql`${event.participantFreeText}`,
              championship: sql`${event.championship}`
            }),
            sides: eventSides
          })
          .from(event)
          // Com a junção o Drizzle qualifica as colunas; sem ela, o `id` da
          // subconsulta dos times seria o do time.
          .innerJoin(bar, eq(bar.id, event.barId))
          .where(
            and(
              isNotNull(event.publishedAt),
              gte(event.startsAt, from),
              to && lte(event.startsAt, to),
              sportId ? sql`${event.sportId} = ${sportId}` : undefined,
              extra
            )
          )
      : []
  ])

  const games: KnownGame[] = [
    ...listed.map((g) => {
      const names = sidesOf(g.title)
      const ids = [g.homeTeamId, g.awayTeamId]
      return {
        source: 'list' as const,
        id: g.id,
        barId: null,
        sportId: g.sportId,
        championship: g.championship,
        title: g.title,
        startsAt: g.startsAt,
        sides: names.map((name, i) => ({ id: ids[i] ?? null, name }))
      }
    }),
    ...published.map(({ participantFreeText, sides, ...g }) => ({
      ...g,
      source: 'bar' as const,
      sides: sides.length
        ? sides
        : sidesOf(participantFreeText?.trim() || '')
            .filter(Boolean)
            .map((name) => ({ id: null, name }))
    }))
  ]

  // Uma consulta por esporte para todos os nomes soltos.
  for (const id of new Set(games.map((g) => g.sportId))) {
    const loose = games
      .filter((g) => g.sportId === id)
      .flatMap((g) => g.sides.filter((s) => !s.id))
    const resolved = await resolveSides(
      id,
      loose.map((s) => s.name)
    )
    for (const [i, side] of loose.entries()) side.id = resolved[i]?.id ?? null
  }
  return games
}

const DAY_MS = 86_400_000

/** O que a tela mostra do outro jogo; não diz de que bar ele é. */
const shown = (g: KnownGame & { conflict: 'time' | 'opponent' }) => ({
  source: g.source,
  conflict: g.conflict,
  title: g.title,
  championship: g.championship,
  startsAt: g.startsAt.toISOString()
})
export type GameConflict = ReturnType<typeof shown>

/** Os jogos da lista da semana e de outros bares que não batem com este. */
export async function readGameConflicts(game: {
  barId: string
  sportId: string
  championship: string
  startsAt: Date
  participantIds?: string[]
  participantFreeText?: string
}): Promise<GameConflict[]> {
  const freeText = game.participantFreeText?.trim()
  const ids = game.participantIds ?? []
  const sides = ids.length
    ? await db
        .select({ id: team.id, name: team.name })
        .from(team)
        .where(inArray(team.id, ids))
    : freeText
      ? await resolveSides(game.sportId, sidesOf(freeText))
      : []
  if (!sides.length) return []
  const at = game.startsAt.getTime()
  const known = await readKnownGames(
    {
      from: new Date(at - DAY_MS),
      to: new Date(at + DAY_MS),
      sportId: game.sportId
    },
    {
      extra: and(eq(bar.isActive, true), sql`${event.barId} <> ${game.barId}`)
    }
  )
  return findConflicts({ ...game, sides }, known).map(shown)
}

/**
 * Para a tela Jogos do Houdini: de cada jogo que os bares publicaram e ainda
 * não acabou, os que não batem com ele (só quem tem algum).
 */
export async function readAllGameConflicts(
  now = new Date()
): Promise<Map<string, GameConflict[]>> {
  const known = await readKnownGames(
    // Desde ontem: o jogo ao vivo e o de mais cedo no mesmo dia.
    { from: new Date(now.getTime() - DAY_MS) }
  )
  const flagged = new Map<string, GameConflict[]>()
  for (const game of known) {
    if (game.source !== 'bar') continue
    const conflicts = findConflicts(
      game,
      known.filter((k) => k.source === 'list' || k.barId !== game.barId)
    )
    if (conflicts.length) flagged.set(game.id, conflicts.map(shown))
  }
  return flagged
}
