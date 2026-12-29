import { db, sql } from '@findsports_oficial/db'
import { fold } from '@findsports_oficial/db/catalog/fold'

/**
 * O time do catálogo (`team`) de cada nome, pelo nome ou por um apelido
 * exato, sem acento; no empate, o mais relevante. Nome sem par fica de fora.
 */
export async function matchTeams(sportId: string, names: string[]) {
  const folded = [...new Set(names.map((n) => fold(n)))]
  if (!folded.length) return new Map<string, { id: string; name: string }>()
  const { rows } = await db.execute<{
    q: string
    id: string
    name: string
  }>(sql`
    SELECT q.q, t.id, t.name
    FROM unnest(ARRAY[${sql.join(
      folded.map((n) => sql`${n}`),
      sql`, `
    )}]::text[]) AS q(q)
    JOIN LATERAL (
      SELECT t.id, t.name FROM team t
      WHERE t.sport_id = ${sportId}
        AND (' | ' || t.search_text || ' | ') LIKE '% | ' || q.q || ' | %'
      ORDER BY (search_normalize(t.name) = q.q) DESC, t.relevance DESC
      LIMIT 1
    ) t ON true
  `)
  return new Map(rows.map((r) => [r.q, { id: r.id, name: r.name }]))
}
