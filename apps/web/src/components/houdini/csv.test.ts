import { expect, test } from 'bun:test'

import { toCsv } from './csv'

test('separa por ;, escapa aspas e quebra, e desarma fórmula', () => {
  expect(
    toCsv([
      ['Bar', 'Nota'],
      ['Bar "do Zé"; Centro', null],
      ['=HYPERLINK("x")', 'linha\nnova']
    ])
  ).toBe(
    '﻿Bar;Nota\r\n"Bar ""do Zé""; Centro";\r\n"\'=HYPERLINK(""x"")";"linha\nnova"'
  )
})
