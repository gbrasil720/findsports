import { fold } from '@findsports_oficial/db/catalog/fold'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { NOISE, splitSides } from './weekly-games/merge'

/*
 * O mesmo jogo com horário ou adversário diferente (WEB-582). Conta pura, uma
 * regra só para o "Novo jogo" (web e app) e para a tela Jogos do Houdini: no
 * mesmo dia, um time em comum e outro início ou outro adversário. Um time não
 * joga duas vezes em 12 h, então um dos dois jogos está errado. Avisa, nunca
 * corrige sozinho: a lista da semana também erra. O banco fica em
 * `known-games.ts`.
 */

/** Um lado do confronto; `id` nulo quando o nome não casou com o catálogo. */
export type Side = { id: string | null; name: string }

export type KnownGame = {
  /** `weekly_game` (a lista da semana) ou `event` (o jogo de um bar). */
  source: 'list' | 'bar'
  id: string
  /** Nulo na lista da semana. */
  barId: string | null
  sportId: string
  championship: string
  title: string
  startsAt: Date
  sides: Side[]
}

type Comparable = Omit<KnownGame, 'source' | 'id' | 'barId' | 'title'>

/**
 * Vira o dia mas é o mesmo jogo: Bears × Bills das 22:20 foi ao ar às 00:20 do
 * dia seguinte.
 */
const NEAR_MS = 6 * 3_600_000

/**
 * Mais longe que isto no mesmo dia, só o mesmo confronto: na NBA, quem joga à
 * 00:30 joga de novo às 22:00, contra outro.
 */
const SAME_DAY_MS = 12 * 3_600_000

const words = (name: string) => {
  const all = fold(name).split(/[^a-z0-9]+/)
  const kept = all.filter((w) => w.length > 2 && !NOISE.has(w))
  return kept.length ? kept : all
}

/**
 * O mesmo time: pelo id quando os dois têm; senão um nome contido no outro
 * ("Sundowns FC" e "Mamelodi Sundowns"; "Manchester City" e "Manchester
 * United" não).
 */
function sameTeam(a: Side, b: Side) {
  if (a.id && b.id) return a.id === b.id
  const [short, long] = [words(a.name), words(b.name)].sort(
    (x, y) => x.length - y.length
  ) as [string[], string[]]
  return short.every((word) => word && long.includes(word))
}

/**
 * Feminino e base usam o time do catálogo do masculino: são outros jogos. A
 * Copinha é sub-20 sem dizer.
 */
function category(game: Comparable) {
  const championship = fold(game.championship)
  const text = [championship, ...game.sides.map((s) => fold(s.name))].join(' ')
  return [
    /\bfem(?:in|\b)|\bwom[ae]n/.test(text) && 'feminino',
    /copinha|\bjunior|\bcopa (?:sp|sao paulo)\b/.test(championship)
      ? '20'
      : /\b(?:sub|u)[- ]?(\d{2})\b/.exec(text)?.[1]
  ].join('|')
}

/** Os lados do texto livre ou do título; o evento sem confronto é um lado só. */
export const sidesOf = (name: string): string[] => splitSides(name) ?? [name]

/**
 * O que não bate entre os dois jogos; nulo quando são o mesmo jogo ou não têm
 * nada a ver. Sem confronto dos dois lados (corrida, luta em texto livre) não
 * compara: a mesma prova tem mais de uma sessão no dia.
 */
export function gameConflict(
  a: Comparable,
  b: Comparable
): 'time' | 'opponent' | null {
  if (a.sportId !== b.sportId) return null
  if (a.sides.length < 2 && b.sides.length < 2) return null
  const apart = Math.abs(a.startsAt.getTime() - b.startsAt.getTime())
  if (apart > NEAR_MS && brasiliaDay(a.startsAt) !== brasiliaDay(b.startsAt))
    return null
  if (category(a) !== category(b)) return null
  const common = a.sides.flatMap((side) => {
    const other = b.sides.find((s) => sameTeam(side, s))
    return other ? [[side, other] as const] : []
  })
  const [pair] = common
  if (!pair || (apart > SAME_DAY_MS && common.length < 2)) return null
  if (apart > 0) return 'time'
  if (common.length > 1 || a.sides.length !== 2 || b.sides.length !== 2)
    return null
  // Mesmo início e um lado igual: o outro lado só é outro time quando os dois
  // casaram com o catálogo. Com nome solto ("Galo"), é o mesmo jogo escrito de
  // outro jeito.
  const restA = a.sides.find((s) => s !== pair[0])
  const restB = b.sides.find((s) => s !== pair[1])
  return restA?.id && restB?.id ? 'opponent' : null
}

/** O mesmo jogo, no mesmo horário: um time em comum e nada diferente. */
const agrees = (a: Comparable, b: Comparable) =>
  a.startsAt.getTime() === b.startsAt.getTime() &&
  a.sides.some((side) => b.sides.some((s) => sameTeam(side, s))) &&
  gameConflict(a, b) === null

/**
 * Os jogos conhecidos que não batem com `game`, um por início e título, a
 * lista da semana primeiro. Quando a lista tem o jogo igual, os outros bares
 * não contam: quem está diferente dela é o outro.
 */
export function findConflicts<T extends KnownGame>(
  game: Comparable,
  known: readonly T[]
): (T & { conflict: 'time' | 'opponent' })[] {
  const list = known.filter((k) => k.source === 'list')
  if (list.some((k) => agrees(game, k))) return []
  const found = new Map<string, T & { conflict: 'time' | 'opponent' }>()
  for (const k of [...list, ...known.filter((k) => k.source === 'bar')]) {
    const conflict = gameConflict(game, k)
    const key = `${k.startsAt.getTime()}|${fold(k.title)}`
    if (conflict && !found.has(key)) found.set(key, { ...k, conflict })
  }
  return [...found.values()]
}
