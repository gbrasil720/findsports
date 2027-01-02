import { expect, test } from 'bun:test'
import { signName } from '../../components/sign-name'
import { productFor, readParams, shortPrice, splitPrice } from './params'

test('sem nada do app, vale o preço de tabela e a volta ao mapa', () => {
  expect(readParams({})).toEqual({
    barName: '',
    newcomer: false,
    indicated: undefined,
    chosen: undefined,
    founder: false
  })
})

test('valor estranho não vira fundador nem plano', () => {
  const read = readParams({
    bar_name: 12,
    reason: 'x',
    indicated_plan: 'gold',
    picked_plan: 'gold',
    founder: 'false'
  })
  expect(read).toEqual(readParams({}))
})

test('booleano em texto é lido', () => {
  expect(readParams({ founder: 'true' }).founder).toBe(true)
})

test('fundador compra o produto de fundador', () => {
  expect(productFor('elite', true)).toBe('elite_founder')
  expect(productFor('elite', false)).toBe('elite')
})

test('tira só os centavos zerados', () => {
  expect(shortPrice('R$\u00a069,00')).toBe('R$\u00a069')
  expect(shortPrice('$1,000.00')).toBe('$1,000')
  expect(shortPrice('R$ 1.000,00')).toBe('R$ 1.000')
  expect(shortPrice('R$ 69,90')).toBe('R$ 69,90')
  expect(shortPrice(undefined)).toBe('')
})

test('separa a moeda do número', () => {
  expect(splitPrice('R$\u00a069')).toEqual(['R$', '69'])
  expect(splitPrice('$1,000')).toEqual(['$', '1,000'])
})

test('nome comprido diminui e depois é cortado', () => {
  expect(signName(' Bar do Zé ')).toEqual({ text: 'Bar do Zé', size: 14 })
  expect(signName('Boteco São Cristóvão').size).toBe(10.5)
  expect(
    [...signName('Espetinho Nossa Senhora da Conceição').text].length
  ).toBe(21)
})
