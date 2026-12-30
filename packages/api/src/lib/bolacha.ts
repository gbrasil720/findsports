import { f1Track } from '@findsports_oficial/db/f1-tracks'
import { teamBadge } from '@findsports_oficial/db/team-colors'

/**
 * A bolacha de chopp que marca um jogo no painel do bar e no cartaz: as cores
 * dos dois times lado a lado, ou o traçado da pista no GP. `null` sem nada que
 * a identifique: a tela põe as iniciais. Só o servidor lê as listas de cores e
 * de pistas, que não entram no JavaScript do site.
 */
export type Bolacha =
  | { sides: [BolachaSide, BolachaSide] }
  | { track: string }
  | null
/** Cor do time e a da faixa. */
export type BolachaSide = [main: string, stripe: string]

/** O lado de um time sem cor cadastrada. */
const NEUTRAL: BolachaSide = ['#8a8980', '#ffffff']

export function bolacha(catalogKeys: readonly (string | null)[]): Bolacha {
  const track = f1Track(catalogKeys[0])
  if (track) return { track: track.d }
  if (catalogKeys.length !== 2) return null
  const [a, b] = catalogKeys.map((key) => teamBadge(key))
  if (!a && !b) return null
  const side = (badge: typeof a): BolachaSide =>
    badge ? [badge.main, badge.stripe] : NEUTRAL
  return { sides: [side(a), side(b)] }
}
