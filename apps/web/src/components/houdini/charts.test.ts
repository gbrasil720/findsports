import { expect, test } from 'bun:test'
import { bucket, endsToday, niceMax, tipShift, whenLabel } from './charts'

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

test('o ponto que ainda não acabou diz até agora', () => {
  expect(whenLabel('2026-12-03', 'dia', false)).toBe('qui, 03/12')
  expect(whenLabel('2026-12-04', 'dia', true)).toBe('hoje, até agora')
  expect(whenLabel('2026-11-30', 'semana', true)).toBe(
    'semana de 30/11, até agora'
  )
  expect(whenLabel('2026-11-23', 'semana', false)).toBe('semana de 23/11')
})

test('a série só chega a hoje se o último dia é o de Brasília agora', () => {
  // 04/12 às 02:00 UTC ainda é 03/12 em Brasília.
  const now = Date.parse('2026-12-04T02:00:00Z')
  expect(endsToday([{ day: '2026-12-03', n: 1 }], now)).toBe(true)
  expect(endsToday([{ day: '2026-12-02', n: 1 }], now)).toBe(false)
  expect(endsToday([], now)).toBe(false)
})
