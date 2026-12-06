import { expect, test } from 'bun:test'

import { lastTouch, whatsappUrl } from './crm'

test('lastTouch conta pelo dia de Brasília', () => {
  const now = new Date('2026-12-06T15:00:00Z')
  expect(lastTouch(null, now)).toBe('nunca')
  expect(lastTouch(new Date('2026-12-06T04:00:00Z'), now)).toBe('hoje')
  // 01:00 UTC do dia 6 ainda é dia 5 em Brasília.
  expect(lastTouch(new Date('2026-12-06T01:00:00Z'), now)).toBe('ontem')
  expect(lastTouch(new Date('2026-12-03T15:00:00Z'), now)).toBe('há 3 dias')
  expect(lastTouch(new Date('2026-10-01T15:00:00Z'), now)).toBe('01/10/2026')
})

test('whatsappUrl põe o 55 uma vez e recusa número curto', () => {
  expect(whatsappUrl('(11) 98765-4321')).toBe('https://wa.me/5511987654321')
  expect(whatsappUrl('+55 11 98765-4321')).toBe('https://wa.me/5511987654321')
  expect(whatsappUrl('4321')).toBeNull()
  expect(whatsappUrl(null)).toBeNull()
})
