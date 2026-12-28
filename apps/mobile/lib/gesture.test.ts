import { expect, test } from 'bun:test'
import { rubberband, thrown } from './gesture'

test('decide pela distância ou por um peteleco curto', () => {
  expect(thrown(140, 0, 120)).toBe(1)
  expect(thrown(-30, -600, 120)).toBe(-1)
  expect(thrown(60, 0, 120)).toBe(0)
})

test('peteleco para trás desiste, e nunca vira o outro lado', () => {
  expect(thrown(130, -800, 120)).toBe(0)
  expect(thrown(-200, 300, 120)).toBe(0)
})

test('borda macia: sempre menos que o dedo', () => {
  expect(rubberband(0, 300)).toBe(0)
  expect(rubberband(100, 300)).toBeLessThan(55)
  expect(rubberband(-100, 300)).toBe(-rubberband(100, 300))
})
