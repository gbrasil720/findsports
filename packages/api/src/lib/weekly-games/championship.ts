import { fold } from '@findsports_oficial/db/catalog/fold'

/*
 * O campeonato é texto livre do bar, e o mesmo chega escrito de vários jeitos
 * ("Final - Copa do Brasil", "Copa do Brasil"). Aqui mora a chave que os junta
 * (WEB-581): sem banco nem rede.
 */

/** Nomes do mesmo campeonato, sem acento nem fase; o primeiro é a chave. */
const SAME_CHAMPIONSHIP: readonly (readonly string[])[] = [
  [
    'brasileirao serie a',
    'brasileirao',
    'campeonato brasileiro',
    'campeonato brasileiro serie a',
    'serie a do brasil'
  ],
  [
    'brasileirao serie b',
    'campeonato brasileiro serie b',
    'serie b do brasil',
    'serie b'
  ],
  ['copa do brasil', 'copa betano do brasil'],
  ['paulistao', 'campeonato paulista', 'paulistao a1', 'paulistao serie a1'],
  ['libertadores', 'copa libertadores', 'conmebol libertadores'],
  [
    'sul americana',
    'copa sul americana',
    'sudamericana',
    'conmebol sudamericana'
  ],
  // O Intercontinental é o que os bares chamam de Mundial no fim do ano.
  [
    'mundial de clubes',
    'mundial de clubes da fifa',
    'fifa intercontinental cup',
    'intercontinental cup',
    'intercontinental',
    'copa intercontinental',
    'copa intercontinental da fifa'
  ],
  [
    'champions league',
    'uefa champions league',
    'champions',
    'liga dos campeoes',
    'liga dos campeoes da uefa'
  ],
  ['premier league', 'english premier league', 'campeonato ingles'],
  ['la liga', 'laliga', 'campeonato espanhol']
]
const KEY_OF = new Map(
  SAME_CHAMPIONSHIP.flatMap((names) =>
    names.map((name) => [name, names[0] as string] as const)
  )
)

/** A fase do torneio, que não muda qual é o campeonato. "Final Four" é nome. */
const STAGE =
  /\b(?:grande final|(?:quartas|oitavas)(?: de final)?|semi ?fina(?:l|is)|fina(?:ls?|is)(?! four)|fase de (?:grupos|liga)|(?:jogo|partida) de (?:ida|volta)|playoffs?|rodada \d+|\d+a? rodada)\b/g
/** "2026", "2026/27", "26/27": a edição também não. */
const EDITION = /\b(?:20\d\d(?:\/\d{2,4})?|\d\d\/\d\d)\b/g

const words = (name: string) => name.replace(/[^a-z0-9]+/g, ' ').trim()
const withoutEdition = (championship: string) =>
  words(fold(championship).replace(EDITION, ' '))

/** O nome traz a fase ("Final - Copa do Brasil")? */
export const hasStage = (championship: string) =>
  withoutEdition(championship).search(STAGE) >= 0

/**
 * A chave do campeonato: igual para as variações do mesmo ("Brasileirão" e
 * "Brasileirão Série A"). Feminino, sub-20 e outra divisão têm chave própria.
 */
export function championshipKey(championship: string) {
  const full = withoutEdition(championship)
  const name =
    words(full.replace(STAGE, ' ')).replace(/^d[aeo]s? /, '') ||
    full ||
    fold(championship)
  return KEY_OF.get(name) ?? name
}
