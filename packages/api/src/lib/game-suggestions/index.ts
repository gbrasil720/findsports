import { db, inArray } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { team } from '@findsports_oficial/db/schema/platform'
import { type Bolacha, bolacha } from '../bolacha'
import { findConflicts, sidesOf } from '../game-conflicts'
import { readKnownGames } from '../known-games'
import { catalogSource } from './catalog'
import { nearbyBarsSource } from './nearby-bars'

/*
 * Sugestões de jogo para o bar publicar com um toque: "Seu primeiro jogo" no
 * cadastro e o passo Jogos do passeio pelo painel. A tela só conhece
 * `GameSuggestion` e `pub.gameSuggestions`; de onde os jogos vêm é a fonte.
 *
 * Duas fontes, nesta ordem: o catálogo dos jogos da semana com onde passa
 * (WEB-433, `catalog.ts`), ordenado pelo que combina com o bar; e, para
 * completar, os jogos que outros bares no ar da mesma cidade já publicaram
 * para os próximos 7 dias (`nearby-bars.ts`). Os campos do catálogo são
 * opcionais: o app e o web publicados antes deles continuam lendo o formato.
 */

/** Um jogo pronto para virar `pub.createEvent`. */
export type GameSuggestion = {
  /** Início em ISO (UTC) e título: o mesmo jogo em vários bares é um só. */
  key: string
  title: string
  sportId: string
  championship: string
  startsAt: string
  /** Times do catálogo, na ordem do confronto (mandante primeiro). */
  participantIds: string[]
  participantFreeText: string | null
  /** Onde passa no Brasil; nulo quando não sabemos (ou fonte sem canal). */
  channels?: string[] | null
  /** Falso quando o canal é a lista da competição, não a transmissão. */
  channelConfirmed?: boolean
  /** Torcedores dos dois times na cidade do bar; nulo abaixo de 10. */
  fansInCity?: number | null
  /** Outros bares do bairro que já publicaram o jogo. */
  barsInNeighborhood?: number | null
  /** Por que combina com o bar, do histórico dele. */
  reason?: string | null
  /** Time da casa que joga ("Seu time"); nulo ou ausente sem ele. */
  houseTeam?: string | null
  /** Confronto clássico pelas regras da busca ("Clássico" no card). */
  classic?: boolean
  /** O primeiro da lista, o que mais combina. */
  featured?: boolean
  /** O jogo em `weekly_game`, para o "Não passo esse". */
  catalogId?: string | null
  /** As cores dos times ou a pista, para o desenho do jogo no painel. */
  bolacha?: Bolacha
}

export type SuggestionRequest = {
  /** O bar que pede: os jogos que ele já tem não voltam como sugestão. */
  barId: string
  city: string
  /** Bairro do bar: os números do catálogo contam os bares dele. */
  neighborhood?: string
  now: Date
  limit: number
}

export interface GameSuggestionSource {
  suggest(request: SuggestionRequest): Promise<GameSuggestion[]>
}

/** Quantas sugestões a tela mostra, e o máximo que ela pode pedir. */
export const GAME_SUGGESTION_LIMIT = 6
export const GAME_SUGGESTION_MAX = 10

const WINDOW_MS = 8 * 86_400_000

/**
 * Tira o jogo de bar perto que não bate com a lista da semana (WEB-582): um
 * toque publicaria o horário errado de outro bar.
 */
async function withoutListConflicts(games: GameSuggestion[], now: Date) {
  if (!games.length) return games
  const list = await readKnownGames(
    {
      from: new Date(now.getTime() - 86_400_000),
      to: new Date(now.getTime() + WINDOW_MS)
    },
    { bars: false }
  )
  return games.filter((game) => {
    const sides = sidesOf(game.title).map((name, i) => ({
      id: game.participantIds[i] ?? null,
      name
    }))
    return !findConflicts(
      { ...game, startsAt: new Date(game.startsAt), sides },
      list
    ).length
  })
}

/**
 * O mesmo jogo nas duas fontes: no mesmo dia, o mesmo título ou um time em
 * comum. A hora de cada bar pode ter minutos de diferença da do catálogo.
 */
export const sameSuggestion = (a: GameSuggestion, b: GameSuggestion) =>
  brasiliaDay(a.startsAt) === brasiliaDay(b.startsAt) &&
  (a.title === b.title ||
    a.participantIds.some((id) => b.participantIds.includes(id)))

/** Catálogo primeiro; os jogos dos bares perto completam até o limite. */
export const gameSuggestionSource: GameSuggestionSource = {
  async suggest(request) {
    const fromCatalog = await catalogSource.suggest(request)
    if (fromCatalog.length >= request.limit) return withBolacha(fromCatalog)
    const nearby = await withoutListConflicts(
      (await nearbyBarsSource.suggest(request)).filter(
        (s) => !fromCatalog.some((c) => sameSuggestion(c, s))
      ),
      request.now
    )
    return withBolacha([...fromCatalog, ...nearby].slice(0, request.limit))
  }
}

async function withBolacha(list: GameSuggestion[]): Promise<GameSuggestion[]> {
  const ids = [...new Set(list.flatMap((s) => s.participantIds))]
  const rows = ids.length
    ? await db
        .select({ id: team.id, catalogKey: team.catalogKey })
        .from(team)
        .where(inArray(team.id, ids))
    : []
  const keys = new Map(rows.map((row) => [row.id, row.catalogKey]))
  return list.map((s) => ({
    ...s,
    bolacha: bolacha(s.participantIds.map((id) => keys.get(id) ?? null))
  }))
}
