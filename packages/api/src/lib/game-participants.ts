import { type SQL, sql } from '@findsports_oficial/db'
import type { eventParticipants } from '@findsports_oficial/db/schema/platform'

/**
 * A ordem do confronto: a que o bar informou (`position`, 0 = mandante) e,
 * nos jogos sem ela (anteriores à coluna), o nome do time. Só este arquivo
 * decide a ordem; `ep` e `t` são os apelidos de `teams` abaixo.
 */
const MATCH_ORDER = sql`ep.position, t.name`

/**
 * Quem joga, para as leituras em SQL cru (WEB-258). Sem os times o jogo era
 * nomeado só pelo campeonato, e dois jogos do mesmo campeonato no mesmo dia
 * ficavam indistinguíveis. `eventId` é a coluna do jogo na consulta de fora
 * (`sql\`e.id\``). Na ordem do confronto, a mesma de "Validar código".
 */
const teams = (eventId: SQL, aggregate: SQL) => sql`(
  SELECT ${aggregate}
  FROM event_participants ep
  JOIN team t ON t.id = ep.team_id
  WHERE ep.event_id = ${eventId}
)`

/** Nomes dos times; a tela monta o título com `gameTitle` (`@findsports_oficial/db/game-title`). */
export const participantNames = (eventId: SQL) =>
  sql<
    string[]
  >`COALESCE(${teams(eventId, sql`json_agg(t.name ORDER BY ${MATCH_ORDER})`)}, '[]'::json)`

/**
 * Times com escudo, para o card da busca. Na ordem do confronto: sem ela o
 * card e o perfil mostravam o mesmo jogo com os times trocados (WEB-345).
 */
export const participantTeams = (eventId: SQL) =>
  sql<
    { name: string; logoUrl: string | null }[]
  >`COALESCE(${teams(eventId, sql`json_agg(json_build_object('name', t.name, 'logoUrl', t.logo_url) ORDER BY ${MATCH_ORDER})`)}, '[]'::json)`

/**
 * A mesma ordem nas leituras do Drizzle: `participants: { orderBy:
 * byMatchOrder }` no relacional, `.orderBy(...byMatchOrder(eventParticipants))`
 * no construtor. Sem isto cada consulta devolve a ordem que o plano der.
 */
export const byMatchOrder = (participant: {
  position: typeof eventParticipants.position
  teamId: typeof eventParticipants.teamId
}) => [
  participant.position,
  sql`(SELECT t.name FROM team t WHERE t.id = ${participant.teamId})`
]

type GameColumns = { id: SQL; participantFreeText: SQL; championship: SQL }

/** O confronto na ordem `order`; fora dele, o que `gameTitle` diz. */
const titled = (game: GameColumns, order: SQL) =>
  sql<string>`COALESCE(
    ${teams(game.id, sql`CASE WHEN count(*) = 2 THEN string_agg(t.name, ' × ' ORDER BY ${order}) END`)},
    NULLIF(btrim(${game.participantFreeText}), ''),
    ${teams(game.id, sql`CASE WHEN count(*) = 1 THEN min(t.name) END`)},
    ${game.championship}
  )`

/**
 * O título pronto, com a regra de `@findsports_oficial/db/game-title`: com
 * exatamente dois times, "A × B"; senão o texto livre não vazio, senão o nome
 * do único time (o GP da corrida), senão o campeonato.
 * `game-participants.integration.test.ts` confere que as duas concordam.
 */
export const gameTitle = (game: GameColumns) => titled(game, MATCH_ORDER)

/**
 * O mesmo jogo, seja qual for a ordem em que o bar pôs os times: com dois
 * times, os nomes em ordem alfabética; senão o título. Junta "A × B" e
 * "B × A" do mesmo horário num jogo só (Explorar, splash, sugestões). Só para
 * agrupar: o que a tela mostra é o `gameTitle`.
 */
export const gameMatchKey = (game: GameColumns) =>
  titled(game, sql`t.name, t.id`)

/**
 * Qual título fica quando o mesmo jogo (`gameMatchKey`) veio de bares com os
 * times em ordens diferentes: o que mais bares usaram e, no empate, o primeiro
 * na ordem dos códigos (a mesma do `COLLATE "C"` de `pubs.todayGames`).
 * `votes` é título → bares que o usaram.
 */
export function majorityTitle(votes: Map<string, Set<string>>): string {
  const [title] = [...votes].sort(
    ([a, barsA], [b, barsB]) =>
      barsB.size - barsA.size || (a < b ? -1 : a > b ? 1 : 0)
  )[0] as [string, Set<string>]
  return title
}

/** Anota que `barId` chamou o jogo de `title`, para o `majorityTitle`. */
export function voteTitle(
  votes: Map<string, Set<string>>,
  title: string,
  barId: string
) {
  const bars = votes.get(title) ?? new Set<string>()
  bars.add(barId)
  votes.set(title, bars)
}
