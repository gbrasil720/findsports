import { describe, expect, test } from 'bun:test'
import { barShareMessage, gameShareMessage, shareWhen } from './share-message'

// Sábado, 5/12/2026, 12:00 em Brasília.
const now = new Date('2026-12-05T15:00:00Z')

describe('share-message', () => {
  test('dia por extenso, hoje e amanhã', () => {
    expect(shareWhen('2026-12-05T22:30:00Z', now)).toBe('Hoje, às 19:30')
    expect(shareWhen('2026-12-06T19:00:00Z', now)).toBe('Amanhã, às 16:00')
    expect(shareWhen('2026-12-08T01:00:00Z', now)).toBe(
      'Segunda-feira, 7 de dezembro, às 22:00'
    )
  })

  test('o jogo em linhas, com tela, som e o link', () => {
    expect(
      gameShareMessage({
        title: 'Palmeiras × Grêmio',
        barName: 'Boteco Brooklyn',
        neighborhood: 'Santo Amaro',
        startsAt: '2026-12-07T19:00:00Z',
        onBigScreen: true,
        withSound: true,
        url: 'https://www.onside.sh/bar/x',
        now
      })
    ).toBe(
      'Palmeiras × Grêmio\nBoteco Brooklyn, Santo Amaro\nSegunda-feira, 7 de dezembro, às 16:00. No telão, com som.\nMarque sua presença na Onside: https://www.onside.sh/bar/x'
    )
  })

  test('ao vivo, quem vai e sem o link', () => {
    expect(
      gameShareMessage({
        title: 'GP de Abu Dhabi',
        barName: 'Bar do Zé',
        startsAt: now,
        live: true,
        going: 1,
        now
      })
    ).toBe(
      'GP de Abu Dhabi\nBar do Zé\nAo vivo agora. 1 pessoa já vai.\nMarque sua presença na Onside:'
    )
  })

  test('o bar sem jogo', () => {
    expect(
      barShareMessage({ barName: 'Copo Sujo', neighborhood: 'Consolação' })
    ).toBe(
      'Copo Sujo, Consolação\nVeja o que vai passar e marque sua presença na Onside:'
    )
  })
})
