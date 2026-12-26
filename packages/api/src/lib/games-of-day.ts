import { db, sql } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  brasiliaDaySql,
  eventNotEndedSql,
  onBrasiliaDaysSql
} from '@findsports_oficial/db/event-window-sql'
import { type TeamBadge, teamBadge } from '@findsports_oficial/db/team-colors'

import { createTtlCache } from './ttl-cache'
import { utcIso } from './utc-timestamp'
import { splitSides } from './weekly-games/merge'

/*
 * "Jogos de hoje" do Explorar do web (WEB-578): os jogos do dia na lista da
 * semana (`weekly_game`), com ou sem bar passando, para a tela não ficar vazia
 * quando nenhum bar por perto publicou. Igual para todo mundo, então vai no
 * cache da instância. O que já acabou vai junto: quem tira é a tela, no
 * relógio dela, e ela precisa saber que o dia teve jogo. Em "hoje" entra ainda
 * o jogo que começou ontem e segue rolando (o das 22:30, à 00:30).
 */

/** Até quantos dias à frente procurar o próximo dia com jogo. */
const NEXT_WITHIN_DAYS = 7

type Row = {
  key: string
  title: string
  championship: string
  starts_at: string
  home: string | null
  away: string | null
  home_catalog: string | null
  away_catalog: string | null
}

export type GameOfDay = {
  key: string
  title: string
  /** Os dois lados de um confronto; nulo numa corrida, por exemplo. */
  sides: [string, string] | null
  /** Sigla e cores de cada lado; nulo no time sem cor cadastrada. */
  badges: [TeamBadge | null, TeamBadge | null]
  championship: string
  startsAt: string
}

export type GamesOfDay = {
  /** Por horário, sem repetir. */
  games: GameOfDay[]
  /** O próximo dia de Brasília com jogo, em até 7 dias; nulo sem nenhum. */
  nextDay: string | null
}

const cache = createTtlCache<GamesOfDay>({ ttlMs: 60_000, maxEntries: 60 })

export async function loadGamesOfDay(
  day: string,
  now = new Date()
): Promise<GamesOfDay> {
  const startsAt = sql`w.starts_at`
  const onDay = onBrasiliaDaysSql(startsAt, day)
  const clock = { startsAt, endsAt: sql`NULL::timestamp` }
  const shown =
    day === brasiliaDay(now)
      ? sql`(${onDay} OR (${onBrasiliaDaysSql(startsAt, brasiliaDay(now, -1))} AND ${eventNotEndedSql(clock, now)}))`
      : onDay
  const [games, next] = await Promise.all([
    // O mesmo jogo pode ter vindo em duas semanas: vale a leitura mais nova.
    db.execute<Row>(sql`
      SELECT * FROM (
        SELECT DISTINCT ON (w.key) w.key, w.title, w.championship, w.starts_at,
          home.name AS home, away.name AS away,
          home.catalog_key AS home_catalog, away.catalog_key AS away_catalog
        FROM weekly_game w
        LEFT JOIN team home ON home.id = w.home_team_id
        LEFT JOIN team away ON away.id = w.away_team_id
        WHERE ${shown}
        ORDER BY w.key, w.updated_at DESC, w.id
      ) g
      ORDER BY g.starts_at, g.title, g.key
    `),
    db.execute<{ day: string | null }>(sql`
      SELECT min(${brasiliaDaySql(startsAt)})::text AS day
      FROM weekly_game w
      WHERE ${onBrasiliaDaysSql(
        startsAt,
        brasiliaDay(`${day}T12:00:00Z`, 1),
        NEXT_WITHIN_DAYS
      )}
    `)
  ])
  return {
    games: games.rows.map((row) => ({
      key: row.key,
      title: row.title,
      // Time fora do catálogo só tem o nome no título; quem o separa é a
      // mesma conta que montou o título.
      sides:
        row.home && row.away ? [row.home, row.away] : splitSides(row.title),
      badges: [teamBadge(row.home_catalog), teamBadge(row.away_catalog)],
      championship: row.championship,
      startsAt: utcIso(row.starts_at)
    })),
    nextDay: next.rows[0]?.day ?? null
  }
}

export const readGamesOfDay = (day: string) =>
  cache.get(day, () => loadGamesOfDay(day))
