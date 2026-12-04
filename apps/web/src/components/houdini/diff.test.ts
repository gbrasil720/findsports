import { expect, test } from 'bun:test'
import { diffWords } from './diff'

test('riscado sai, acid entra, o resto fica', () => {
  expect(
    diffWords('Telão grande e chopp gelado.', 'Telão enorme e chopp gelado.')
  ).toEqual([
    { text: 'Telão ', kind: 'same' },
    { text: 'grande ', kind: 'out' },
    { text: 'enorme ', kind: 'in' },
    { text: 'e chopp gelado.', kind: 'same' }
  ])
})

test('sem descrição no ar, tudo entra', () => {
  expect(diffWords('', 'Bar novo.')).toEqual([
    { text: 'Bar novo.', kind: 'in' }
  ])
})

test('apagar o fim', () => {
  expect(diffWords('Um dois três', 'Um dois')).toEqual([
    { text: 'Um dois', kind: 'same' },
    { text: 'três', kind: 'out' }
  ])
})
