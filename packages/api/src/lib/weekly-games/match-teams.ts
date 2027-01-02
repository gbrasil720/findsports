import { db, sql } from '@findsports_oficial/db'
import { fold } from '@findsports_oficial/db/catalog/fold'
import { withoutClubAffixes } from './merge'

/**
 * O time do catálogo (`team`) de cada lado de cada jogo, pelo nome ou por um
 * apelido exato, sem acento e, se preciso, sem "FC" nas pontas. Nome sem par
 * fica de fora. O apelido de mais de um time ("Athletic" é o de Bilbao e o de
 * Minas) é o do país do adversário, senão o mais relevante; sem adversário no
 * catálogo não dá para saber, e fica de fora.
 */
export async function matchTeams(sportId: string, games: string[][]) {
  const names = [
    ...new Set(games.flat().flatMap((n) => [fold(n), withoutClubAffixes(n)]))
  ]
  if (!names.length) return []
  const { rows } = await db.execute<{
    q: string
    id: string
    name: string
    country: string | null
    exact: boolean
  }>(sql`
    SELECT q.q, t.id, t.name, t.country, search_normalize(t.name) = q.q AS exact
    FROM unnest(ARRAY[${sql.join(
      names.map((n) => sql`${n}`),
      sql`, `
    )}]::text[]) AS q(q)
    JOIN team t ON t.sport_id = ${sportId}
      AND (' | ' || t.search_text || ' | ') LIKE '% | ' || q.q || ' | %'
    ORDER BY exact DESC, t.relevance DESC
  `)
  const named = (name: string) => rows.filter((r) => r.q === name)
  return games.map((sides) => {
    const found = sides.map((side) => {
      const teams = named(fold(side))
      return teams.length ? teams : named(withoutClubAffixes(side))
    })
    return found.map((teams, i) => {
      const [first] = teams
      if (!first || first.exact || teams.length === 1) return first
      const other = found[1 - i]?.[0]
      return other && (teams.find((t) => t.country === other.country) ?? first)
    })
  })
}
