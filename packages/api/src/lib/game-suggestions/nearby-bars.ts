import { db, sql } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  brasiliaDayStartSql,
  brasiliaTodaySql,
  utcNowSql
} from '@findsports_oficial/db/event-window-sql'
import {
  gameMatchKey,
  gameTitle,
  majorityTitle,
  voteTitle
} from '../game-participants'
import { utcIso } from '../utc-timestamp'
import type {
  GameSuggestion,
  GameSuggestionSource,
  SuggestionRequest
} from './index'

/*
 * "Jogos que outros bares perto já marcaram": o que os bares no ar da mesma
 * cidade publicaram para os próximos 7 dias. Rascunho não entra (o torcedor
 * não vê). Cidade comparada sem caixa nem acento (`search_normalize`). Do
 * próprio bar vêm todos, desde o começo de hoje e com os rascunhos: o jogo que
 * ele já tem no dia não volta, mesmo com a hora corrigida.
 */

const WINDOW_DAYS = 7
/** Teto de linhas (jogo × bar) lidas antes de juntar por jogo. */
const ROW_LIMIT = 500

export type SuggestionRow = {
  bar_id: string
  sport_id: string
  championship: string
  starts_at: string
  participant_free_text: string | null
  participant_ids: string[] | null
  title: string
  /** `gameMatchKey`: o mesmo jogo com os times em qualquer ordem. */
  match_key: string
}

const sameDayKey = (startsAt: string, matchKey: string) =>
  `${brasiliaDay(startsAt)}|${matchKey}`

/**
 * Junta as linhas por jogo (início + times em qualquer ordem), tira os que o
 * bar já tem no dia e fica com os `limit` que mais bares marcaram, na ordem do
 * início.
 */
export function groupSuggestions(
  rows: SuggestionRow[],
  { barId, limit }: Pick<SuggestionRequest, 'barId' | 'limit'>
): GameSuggestion[] {
  const games = new Map<
    string,
    GameSuggestion & { sameDay: string; bars: Set<string> }
  >()
  // Por jogo: título → bares, e a ordem dos times de cada título. Com os
  // times em ordens diferentes, vale a da maioria (`majorityTitle`).
  const titles = new Map<string, Map<string, Set<string>>>()
  const orders = new Map<string, string[]>()
  const own = new Set<string>()
  for (const row of rows) {
    const startsAt = utcIso(row.starts_at)
    const key = `${startsAt}|${row.match_key}`
    if (row.bar_id === barId) {
      own.add(sameDayKey(startsAt, row.match_key))
      continue
    }
    const game = games.get(key) ?? {
      key,
      title: row.title,
      sportId: row.sport_id,
      championship: row.championship,
      startsAt,
      participantIds: row.participant_ids ?? [],
      participantFreeText: row.participant_free_text || null,
      sameDay: sameDayKey(startsAt, row.match_key),
      bars: new Set<string>()
    }
    game.bars.add(row.bar_id)
    games.set(key, game)
    const votes = titles.get(key) ?? new Map<string, Set<string>>()
    voteTitle(votes, row.title, row.bar_id)
    titles.set(key, votes)
    if (!orders.has(`${key}|${row.title}`)) {
      orders.set(`${key}|${row.title}`, row.participant_ids ?? [])
    }
  }
  for (const game of games.values()) {
    game.title = majorityTitle(titles.get(game.key) as Map<string, Set<string>>)
    game.participantIds = orders.get(`${game.key}|${game.title}`) ?? []
  }
  return [...games.values()]
    .filter((game) => !own.has(game.sameDay))
    .sort(
      (a, b) =>
        b.bars.size - a.bars.size || a.startsAt.localeCompare(b.startsAt)
    )
    .slice(0, limit)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map(({ bars: _bars, sameDay: _sameDay, ...game }) => game)
}

export const nearbyBarsSource: GameSuggestionSource = {
  async suggest(request) {
    const now = utcNowSql(request.now)
    const { rows } = await db.execute<SuggestionRow>(sql`
      SELECT e.bar_id, e.sport_id, e.championship, e.starts_at,
             e.participant_free_text,
             (SELECT array_agg(ep.team_id ORDER BY ep.position, ep.team_id)
              FROM event_participants ep WHERE ep.event_id = e.id) AS participant_ids,
             ${gameTitle({
               id: sql`e.id`,
               participantFreeText: sql`e.participant_free_text`,
               championship: sql`e.championship`
             })} AS title,
             ${gameMatchKey({
               id: sql`e.id`,
               participantFreeText: sql`e.participant_free_text`,
               championship: sql`e.championship`
             })} AS match_key
      FROM event e
      JOIN bar b ON b.id = e.bar_id
      WHERE e.starts_at >= ${brasiliaDayStartSql(brasiliaTodaySql(request.now))}
        AND e.starts_at < ${now} + make_interval(days => ${WINDOW_DAYS})
        AND (
          b.id = ${request.barId}
          OR (
            e.starts_at > ${now}
            AND e.published_at IS NOT NULL
            AND b.is_active
            AND search_normalize(b.city) = search_normalize(${request.city})
          )
        )
      ORDER BY e.starts_at, e.id
      LIMIT ${ROW_LIMIT}
    `)
    return groupSuggestions(rows, request)
  }
}
