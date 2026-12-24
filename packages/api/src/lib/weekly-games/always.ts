/**
 * Campeonatos que entram toda semana no catálogo, mesmo sem bar que os passe
 * (`readScope`), pelo slug do esporte. Com jogo na semana, também não ficam de
 * fora da lista do bar novo, nesta ordem (`game-suggestions/rank.ts`): a NFL
 * vem antes porque a nota do bar novo só puxa futebol.
 */
export const ALWAYS_CHAMPIONSHIPS: Record<string, readonly string[]> = {
  'futebol-americano': ['NFL'],
  futebol: [
    'Paulistão',
    'Brasileirão Série A',
    'Copa do Brasil',
    'Libertadores'
  ]
}
