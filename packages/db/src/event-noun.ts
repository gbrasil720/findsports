/**
 * Como chamar o que passa no telão, por esporte (dono, 08/12/2026, opção B):
 * cada esporte com o nome dele ("jogo", "corrida", "luta") quando a frase fala
 * de um evento ou de eventos de um esporte só; numa contagem que mistura
 * esportes, neutro ("5 na tela"). Frase sem evento nenhum não passa por aqui:
 * vira texto neutro onde está ("Sem nada marcado").
 *
 * Todo esporte da plataforma tem de estar em `EVENT_NOUNS`: o teste confere
 * contra o catálogo (`catalog/data/<slug>.json`) e a semente dos esportes.
 * Slug desconhecido cai em "jogo", o termo da casa.
 *
 * Módulo sem imports de propósito: é lido pelo servidor, pelo web e pelo app
 * (`@findsports_oficial/db/event-noun`).
 */

export type EventNoun = {
  one: string
  many: string
  /** Para a concordância: "Sua corrida", "a próxima luta", "marcada". */
  female: boolean
}

const JOGO: EventNoun = { one: 'jogo', many: 'jogos', female: false }

export const EVENT_NOUNS: Record<string, EventNoun> = {
  futebol: JOGO,
  basquete: JOGO,
  volei: JOGO,
  'futebol-americano': JOGO,
  tenis: JOGO,
  'formula-1': { one: 'corrida', many: 'corridas', female: true },
  'mma-ufc': { one: 'luta', many: 'lutas', female: true }
}

/** O nome do evento de um esporte; sem esporte ou desconhecido, "jogo". */
export function eventNoun(sport?: string | null): EventNoun {
  return (sport && EVENT_NOUNS[sport]) || JOGO
}

/** "1 jogo", "2 corridas". */
export function countOf(n: number, noun: EventNoun): string {
  return `${n} ${n === 1 ? noun.one : noun.many}`
}

/**
 * Quantos eventos, pelos esportes de cada um: de um tipo só, pelo nome dele
 * ("3 jogos", "2 corridas"); misturando, "5 na tela". Futebol e basquete são
 * os dois "jogo": "4 jogos".
 */
export function eventCount(sports: readonly (string | null | undefined)[]) {
  const kinds = new Set(sports.map((s) => eventNoun(s).one))
  if (kinds.size > 1) return `${sports.length} na tela`
  return countOf(sports.length, eventNoun(sports[0]))
}

/**
 * A mesma regra quando só se sabe o total e os esportes distintos
 * (`pubs.gameDays`): `n` eventos de `sports`.
 */
export function eventTotal(
  n: number,
  sports: readonly (string | null | undefined)[]
): string {
  const kinds = new Set(sports.map((s) => eventNoun(s).one))
  if (kinds.size > 1) return `${n} na tela`
  return countOf(n, eventNoun(sports[0]))
}

/**
 * Cada tipo com a sua conta, na ordem em que aparece: "3 jogos, 1 corrida e
 * 1 luta". Para onde cabe a frase inteira (a abertura).
 */
export function eventBreakdown(
  sports: readonly (string | null | undefined)[]
): string {
  const counts = new Map<string, { n: number; noun: EventNoun }>()
  for (const s of sports) {
    const noun = eventNoun(s)
    const c = counts.get(noun.one) ?? { n: 0, noun }
    c.n += 1
    counts.set(noun.one, c)
  }
  const parts = [...counts.values()].map((c) => countOf(c.n, c.noun))
  if (parts.length < 2) return parts[0] ?? countOf(0, JOGO)
  return `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}`
}

/** "Seu jogo" / "Sua corrida". */
export function yourEvent(sport?: string | null): string {
  const noun = eventNoun(sport)
  return `${noun.female ? 'Sua' : 'Seu'} ${noun.one}`
}

/**
 * O nome com as palavras que concordam com ele, para montar a frase sem
 * ternário em cada tela: `${w.ofThis} ${w.one}` = "desta corrida".
 */
export function eventWords(sport?: string | null) {
  const noun = eventNoun(sport)
  const f = noun.female
  return {
    ...noun,
    the: f ? 'a' : 'o',
    of: f ? 'da' : 'do',
    this: f ? 'esta' : 'este',
    ofThis: f ? 'desta' : 'deste',
    inThis: f ? 'nesta' : 'neste',
    next: f ? 'próxima' : 'próximo',
    your: f ? 'Sua' : 'Seu',
    good: f ? 'Boa' : 'Bom',
    ended: f ? 'encerrada' : 'encerrado',
    marked: f ? 'marcada' : 'marcado',
    same: f ? 'a mesma' : 'o mesmo'
  }
}
