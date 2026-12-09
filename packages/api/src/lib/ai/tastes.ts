import { db, eq, sql } from '@findsports_oficial/db'
import { fold } from '@findsports_oficial/db/catalog/fold'
import { userFavoriteBars } from '@findsports_oficial/db/schema/platform'
import {
  RATING_REASONS,
  type RatingReasonId,
  reasonLabel
} from '../rating-reasons'
import { RECOMMENDATION_DISMISS_COOLDOWN_DAYS } from '../recommendations/ranking'
import { visit } from '../visits'

/**
 * "Meus gostos" da busca com IA (TestFlight 13): além de esportes, times e
 * raio, o que a pessoa já fez na Onside. Bares onde foi (visita verificada,
 * `lib/visits.ts`) e que salvou, os que dispensou em Bares pra você (30 dias,
 * a mesma regra do recomendador) e o que costuma pesar quando avalia.
 *
 * Os números vão à ferramenta de busca como dado de cada bar, e a frase que
 * explica a escolha (`tastesLine`) é escrita aqui, a partir deles: o modelo
 * ordena, não inventa "você já foi 3 vezes".
 */
export type Tastes = {
  sports: string[]
  teams: string[]
  radiusKm: number | null
  visits: Map<string, number>
  saved: Set<string>
  dismissed: Set<string>
  /** Etiquetas de "O que pesou?" mais marcadas quando voltaria. */
  praises: RatingReasonId[]
  /** E quando não voltaria. */
  complaints: RatingReasonId[]
}

const DAY_MS = 86_400_000
const KNOWN = new Set<string>(RATING_REASONS.map((r) => r.id))

/** Uma etiqueta conta como gosto marcada ao menos duas vezes. */
export const REASON_MIN = 2

export async function readTasteHistory(userId: string, now: Date) {
  const cutoff = new Date(
    now.getTime() - RECOMMENDATION_DISMISS_COOLDOWN_DAYS * DAY_MS
  )
  const [visits, saved, dismissed, reasons] = await Promise.all([
    db
      .select({ barId: visit.barId, n: sql<number>`count(*)::int` })
      .from(visit)
      .where(eq(visit.userId, userId))
      .groupBy(visit.barId),
    db
      .select({ barId: userFavoriteBars.barId })
      .from(userFavoriteBars)
      .where(eq(userFavoriteBars.userId, userId)),
    db.execute<{ bar_id: string }>(sql`
      SELECT DISTINCT bar_id FROM recommendation_event
      WHERE actor_user_id = ${userId} AND type = 'dismiss'
        AND bar_id IS NOT NULL AND occurred_at >= ${cutoff}
    `),
    db.execute<{ reason: string; would_return: boolean; n: number }>(sql`
      SELECT reason, would_return, count(*)::int AS n
      FROM bar_rating, unnest(reasons) AS reason
      WHERE actor_user_id = ${userId}
      GROUP BY reason, would_return
    `)
  ])
  const top = (wouldReturn: boolean) =>
    reasons.rows
      .filter(
        (r) =>
          r.would_return === wouldReturn &&
          r.n >= REASON_MIN &&
          KNOWN.has(r.reason)
      )
      .sort((a, b) => b.n - a.n)
      .slice(0, 3)
      .map((r) => r.reason as RatingReasonId)
  return {
    visits: new Map(visits.map((v) => [v.barId, v.n])),
    saved: new Set(saved.map((s) => s.barId)),
    dismissed: new Set(dismissed.rows.map((d) => d.bar_id)),
    praises: top(true),
    complaints: top(false)
  }
}

/** A linha do contexto do modelo: o que vale quando o pedido não diz. */
export function tastesContext(t: Tastes) {
  const quote = (list: string[]) => list.map((v) => `«${v}»`).join(', ')
  const parts = [
    t.sports.length ? `esportes ${quote(t.sports)}` : null,
    t.teams.length ? `times ${quote(t.teams)}` : null,
    t.praises.length
      ? `costuma elogiar ${t.praises.map(reasonLabel).join(', ')}`
      : null,
    t.complaints.length
      ? `costuma reclamar de ${t.complaints.map(reasonLabel).join(', ')}`
      : null
  ].filter(Boolean)
  if (!parts.length && !t.visits.size && !t.saved.size) return null
  return [
    `Gostos do torcedor (use quando o pedido não disser outra coisa): ${parts.join('; ') || 'nenhum declarado'}.`,
    'Não filtre a busca pelos gostos: busque como o pedido diz. A lista já volta ordenada pelos gostos (o jogo do time dele, `voce_foi`, `salvo`); num pedido vago, recomende nessa ordem. Não comente os gostos no texto: o app escreve essa parte.'
  ].join(' ')
}

/** Etiqueta de avaliação → característica do bar que a confirma. */
const REASON_AMENITY: Partial<Record<RatingReasonId, number>> = {
  screen: 1,
  sound: 2
}

/**
 * Quanto um bar combina com os gostos: o jogo de um time dele (3), onde já
 * foi (2), salvo (1) e o que costuma elogiar (1). A busca reordena por isso,
 * sem tirar nada da lista; empate fica na ordem da busca (distância).
 */
export function tasteScore(t: Tastes, b: LineBar) {
  const game = b.gameTitle ? fold(b.gameTitle) : ''
  return (
    (t.teams.some((name) => game.includes(fold(name))) ? 3 : 0) +
    ((t.visits.get(b.id) ?? 0) > 0 ? 2 : 0) +
    (t.saved.has(b.id) ? 1 : 0) +
    (t.praises.some((r) => {
      const amenity = REASON_AMENITY[r]
      return amenity !== undefined && b.amenities.includes(amenity)
    })
      ? 1
      : 0)
  )
}

/** Como a pessoa escreveria telão e som (elogio, ou pedido na conversa). */
export const AMENITY_WORDS: Record<number, string[]> = {
  1: [
    'telao',
    'teloes',
    'tela',
    'telas',
    'tv',
    'tvs',
    'televisao',
    'televisoes',
    'projetor',
    'projetores'
  ],
  2: ['som', 'sons', 'audio', 'narracao']
}

/**
 * Os filtros de uma busca que só podem ter vindo dos gostos: time dos gostos
 * e característica de um elogio, que a mensagem não escreve com essas
 * letras. Apelido ("mengão") passa por aqui também: a busca refeita avisa o
 * modelo, que diz que não achou quando o time foi pedido.
 */
export function tasteOnlyFilters(
  t: Tastes,
  message: string,
  teams: string[],
  amenities: number[]
) {
  const asked = fold(message)
  const praised = new Set(
    t.praises.flatMap((r) => {
      const id = REASON_AMENITY[r]
      return id === undefined ? [] : [id]
    })
  )
  return {
    teams: teams.filter(
      (name) => t.teams.includes(name) && !asked.includes(fold(name))
    ),
    amenities: amenities.filter(
      (id) =>
        praised.has(id) &&
        !(AMENITY_WORDS[id] ?? []).some((w) => asked.includes(w))
    )
  }
}

type LineBar = {
  id: string
  name: string
  amenities: number[]
  gameTitle: string | null
}

/**
 * "Pelos seus gostos: …", só com fatos do banco sobre os bares que a
 * resposta recomendou. Nula quando nenhum gosto pesou.
 */
export function tastesLine(
  t: Tastes,
  bars: LineBar[],
  left: string[],
  message: string
): string | null {
  const asked = fold(message)
  const facts: string[] = []
  const first = bars[0]?.gameTitle
  const team = t.teams.find(
    (name) =>
      !asked.includes(fold(name)) && !!first && fold(first).includes(fold(name))
  )
  // Sem artigo ("o Bar do Zé", "a Esquina"): o nome vem do dono.
  if (team) facts.push(`${team} joga`)
  for (const b of bars.slice(0, 2)) {
    const n = t.visits.get(b.id) ?? 0
    const praised = t.praises.find((r) => {
      const amenity = REASON_AMENITY[r]
      return amenity !== undefined && b.amenities.includes(amenity)
    })
    const bits = [
      n > 0 ? `você já foi ${n === 1 ? 'uma vez' : `${n} vezes`}` : null,
      n === 0 && t.saved.has(b.id) ? 'você salvou' : null,
      praised
        ? `tem ${reasonLabel(praised).toLocaleLowerCase('pt-BR')}, que você costuma elogiar`
        : null
    ].filter(Boolean)
    if (bits.length) facts.push(`${b.name}: ${bits.join(', ')}`)
  }
  if (left.length === 1) facts.push(`${left[0]} ficou de fora: você dispensou`)
  else if (left.length > 1)
    facts.push(`${left.length} bares que você dispensou ficaram de fora`)
  if (!facts.length) return null
  return `Pelos seus gostos: ${facts.join('; ')}.`
}
