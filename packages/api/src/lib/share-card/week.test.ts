import { expect, test } from 'bun:test'
import { renderPoster } from './render'
import {
  buildWeekPoster,
  initialsOf,
  shortWhen,
  type WeekGame,
  weekTitle
} from './week'

const game = (day: string, title = 'Cruzeiro × Flamengo'): WeekGame => ({
  startsAt: new Date(`${day}T22:30:00Z`),
  title,
  championship: 'Copa do Mundo de Clubes',
  bolacha: null
})

test('título da semana e hora curta, no dia de Brasília', () => {
  expect(weekTitle([])).toBe('Tem jogo aqui')
  expect(weekTitle([game('2026-11-03'), game('2026-11-08')])).toBe(
    'Jogos da semana, 3 a 8 de novembro'
  )
  expect(weekTitle([game('2026-12-29'), game('2027-01-03')])).toBe(
    'Jogos da semana, 29 de dezembro a 3 de janeiro'
  )
  expect(weekTitle([game('2026-11-03'), game('2026-11-03')])).toBe(
    'Jogos de 3 de novembro'
  )
  // 00:30 UTC de quarta ainda é terça em Brasília.
  expect(shortWhen(new Date('2026-11-04T00:30:00Z'))).toBe('Ter 21:30')
  expect(initialsOf('Copa do Mundo de Clubes')).toBe('CMC')
  expect(initialsOf('brasileirão')).toBe('B')
})

test('o cartaz vira PNG nos três formatos, com zero, um e muitos jogos', async () => {
  for (const [format, height] of [
    ['story', 1920],
    ['feed', 1350],
    ['og', 630]
  ] as const) {
    for (const n of [0, 1, 6, 14]) {
      const games = Array.from({ length: n }, () => game('2026-11-03'))
      const png = await renderPoster((m) =>
        buildWeekPoster(
          {
            barName: 'Bar do Zé',
            url: 'https://www.onside.sh/bar/3f2a9c1b',
            games
          },
          format,
          m
        )
      )
      expect(new DataView(png.buffer, png.byteOffset).getUint32(20)).toBe(
        height
      )
    }
  }
})
