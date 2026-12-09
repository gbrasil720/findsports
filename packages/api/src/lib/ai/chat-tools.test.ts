import { expect, test } from 'bun:test'
import { toChatBar, unaskedScreenTerms } from './chat-tools'

const now = new Date('2026-10-24T12:00:00Z')
const barWith = (game: {
  participants: { team: { name: string; logoUrl: null } }[]
  participantFreeText: string | null
}) =>
  ({
    id: 'bar',
    name: 'Bar do Zé',
    neighborhood: 'Pinheiros',
    latitude: '-23.5614',
    longitude: '-46.6912',
    distance_km: 1,
    photo_url: null,
    plan: 'pro',
    rating: null,
    averageSpendCents: null,
    nextEvent: {
      id: 'jogo',
      championship: 'Brasileirão',
      startsAt: '2026-10-24T22:00:00.000Z',
      endsAt: null,
      sport: { name: 'Fórmula 1', slug: 'formula-1' },
      ...game
    }
  }) as unknown as Parameters<typeof toChatBar>[0]

const team = (name: string) => ({ team: { name, logoUrl: null } })

test('o card do chat dá o título do jogo pela regra de todas as telas', () => {
  // Três pilotos não são confronto: o texto livre (antes, o chat o usava
  // mesmo vazio, e o card saía sem título).
  expect(
    toChatBar(
      barWith({
        participants: [team('Norris'), team('Piastri'), team('Leclerc')],
        participantFreeText: 'GP de São Paulo'
      }),
      now
    ).game?.title
  ).toBe('GP de São Paulo')
  // Texto livre vazio: antes o título saía vazio, no lugar do campeonato.
  expect(
    toChatBar(barWith({ participants: [], participantFreeText: '' }), now).game
      ?.title
  ).toBe('Brasileirão')
  expect(
    toChatBar(
      barWith({
        participants: [team('Corinthians'), team('Palmeiras')],
        participantFreeText: null
      }),
      now
    ).game?.title
  ).toBe('Corinthians × Palmeiras')
})

test('o card do chat leva as coordenadas do bar em número (WEB-432)', () => {
  const card = toChatBar(
    barWith({ participants: [], participantFreeText: null }),
    now
  )
  expect(card.latitude).toBe(-23.5614)
  expect(card.longitude).toBe(-46.6912)
})

test('o card do chat leva o esporte do jogo', () => {
  const card = toChatBar(
    barWith({ participants: [], participantFreeText: null }),
    now
  )
  expect(card.game?.sportSlug).toBe('formula-1')
})

test('telão e som que ninguém escreveu saem da busca do Jules', () => {
  // TestFlight 14: "Queria assistir uma luta" virou filtro de som e telão.
  expect(
    unaskedScreenTerms(
      ['som_do_jogo', 'telao', 'pix'],
      'Queria assistir uma luta, tem algo ai?? Procura em outros dias pfv'
    )
  ).toEqual(['som_do_jogo', 'telao'])
  expect(
    unaskedScreenTerms(['som_do_jogo', 'telao'], 'Bar com telão e com som?')
  ).toEqual([])
  expect(unaskedScreenTerms(['telao'], 'Quero um bar com projetores')).toEqual(
    []
  )
  // Palavra inteira: "somente" não pede som.
  expect(unaskedScreenTerms(['som_do_jogo'], 'somente hoje')).toEqual([
    'som_do_jogo'
  ])
})
