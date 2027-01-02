import { expect, test } from 'bun:test'
import { validShareCalls } from './share-card'

/** O cartaz fala em nome do bar: a chamada que o jogo desmente não vale. */
test('as chamadas do bar só valem quando são verdade', () => {
  const today = { when: 'Hoje · 21:30', onBigScreen: true, withSound: true }
  expect(validShareCalls('bar', today)).toEqual([0, 1, 2, 3])
  expect(validShareCalls('bar', { ...today, withSound: false })).toEqual([
    1, 2, 3
  ])
  expect(
    validShareCalls('bar', {
      when: 'Sáb 28/11 · 17:00',
      onBigScreen: false,
      withSound: true
    })
  ).toEqual([2, 3])
  // As do torcedor falam dele, não do bar.
  expect(
    validShareCalls('fan', {
      when: 'Amanhã · 16:00',
      onBigScreen: false,
      withSound: false
    })
  ).toEqual([0, 1, 2, 3])
})
