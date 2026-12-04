import { expect, test } from 'bun:test'
import { adTotals, costPer } from './ads'

test('custo por cadastro só conta campanha com gasto', () => {
  expect(
    adTotals([
      { spendCents: 41280, signups: 41, barsLive: 19 },
      { spendCents: 26000, signups: 118, barsLive: 0 },
      { spendCents: null, signups: 6, barsLive: 2 }
    ])
  ).toEqual({
    spendCents: 67280,
    signups: 165,
    perSignupCents: 67280 / 159,
    barsLive: 21
  })
  expect(adTotals([{ spendCents: null, signups: 3, barsLive: 0 }])).toEqual({
    spendCents: 0,
    signups: 3,
    perSignupCents: null,
    barsLive: 0
  })
  expect(costPer(1000, 0)).toBeNull()
  expect(costPer(null, 4)).toBeNull()
  expect(costPer(1000, 4)).toBe(250)
})
