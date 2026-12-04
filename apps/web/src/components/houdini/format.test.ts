import { expect, test } from 'bun:test'

import { nowLine, parseCount, parseReais, when } from './format'

test('nowLine escreve o dia e a hora de Brasília como no design', () => {
  // 00:47 UTC do dia 23 ainda é 22 em Brasília.
  expect(nowLine(new Date('2026-10-23T00:47:00Z'))).toBe(
    'Qui, 22 out · 21:47 em Brasília'
  )
})

test('when diz hoje, ontem ou a data, pelo calendário de Brasília', () => {
  const now = new Date('2026-10-22T23:00:00Z') // 20:00 em Brasília
  expect(when(new Date('2026-10-22T13:05:00Z'), now)).toBe('hoje 10:05')
  expect(when(new Date('2026-10-22T02:30:00Z'), now)).toBe('ontem 23:30')
  expect(when(new Date('2026-10-12T12:00:00Z'), now)).toBe('12/10 09:00')
})

test('parseReais lê o gasto como a Meta e o teclado escrevem', () => {
  expect(parseReais('27,31')).toBe(2731)
  expect(parseReais('27.31')).toBe(2731)
  expect(parseReais('27')).toBe(2700)
  expect(parseReais(' 1.234,56 ')).toBe(123456)
  expect(parseReais('1.234')).toBe(123400)
  for (const bad of ['', 'abc', '1,2,3', '12,345', 'R$ 10', '-5'])
    expect(parseReais(bad)).toBeNull()
})

test('parseCount aceita inteiro com ou sem ponto de milhar e recusa o resto', () => {
  expect(parseCount('38200')).toBe(38200)
  expect(parseCount('38.200')).toBe(38200)
  expect(parseCount(' ')).toBe(0)
  expect(parseCount('-12')).toBeNull()
  expect(parseCount('1,5')).toBeNull()
  expect(parseCount('1.5')).toBeNull()
})
