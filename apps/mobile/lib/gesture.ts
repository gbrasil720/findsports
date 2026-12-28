/*
 * As contas de soltar e resistir dos gestos (skill `gestures`), num lugar só.
 * Rodam no thread de UI.
 */

/** Quanto mais longe do lugar, menos a peça segue o dedo (borda macia). */
export function rubberband(offset: number, dimension: number) {
  'worklet'
  return (offset * dimension * 0.55) / (dimension + 0.55 * Math.abs(offset))
}

/** Onde o dedo pararia se continuasse desacelerando (curva da Apple). */
export function project(velocity: number) {
  'worklet'
  return ((velocity / 1000) * 0.998) / (1 - 0.998)
}

/**
 * O lado para onde a peça solta em `x` foi jogada (-1 ou 1), ou 0 se ela volta.
 * Peteleco para trás desiste: sem comparar os sinais, puxar para Curti e
 * devolver rápido jogava o card em Passo.
 */
export function thrown(x: number, velocity: number, commit: number) {
  'worklet'
  const end = x + project(velocity)
  return Math.abs(end) > commit && Math.sign(end) === Math.sign(x)
    ? Math.sign(x)
    : 0
}
