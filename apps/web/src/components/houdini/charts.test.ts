import { expect, test } from 'bun:test'
import { bucket, niceMax, tipShift, whenLabel } from './charts'

const days = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    n: 1
  }))

test('até 120 dias fica por dia', () => {
  expect(bucket(days(90))).toEqual({ points: days(90), unit: 'dia' })
})

test('365 dias viram semanas que terminam hoje', () => {
  const { points, unit } = bucket(days(365))
  expect(unit).toBe('semana')
  expect(points).toHaveLength(53)
  // Só a primeira semana fica menor: 365 = 52 × 7 + 1.
  expect(points[0]?.n).toBe(1)
  expect(points.slice(1).every((p) => p.n === 7)).toBe(true)
  expect(points.at(-1)?.day).toBe(days(365)[358]?.day)
})

test('topo do eixo', () => {
  expect(niceMax(0)).toBe(4)
  expect(niceMax(7)).toBe(10)
  expect(niceMax(140)).toBe(200)
})

test('dica encosta na borda perto das pontas', () => {
  expect(tipShift(0, 30)).toBe('0')
  expect(tipShift(15, 30)).toBe('-50%')
  expect(tipShift(29, 30)).toBe('-100%')
})

test('o último ponto é hoje e diz até agora', () => {
  expect(whenLabel('2026-12-03', 28, 30, 'dia')).toBe('qui, 03/12')
  expect(whenLabel('2026-12-04', 29, 30, 'dia')).toBe('hoje, até agora')
  expect(whenLabel('2026-11-30', 52, 53, 'semana')).toBe(
    'semana de 30/11, até agora'
  )
  expect(whenLabel('2026-11-23', 51, 53, 'semana')).toBe('semana de 23/11')
})
