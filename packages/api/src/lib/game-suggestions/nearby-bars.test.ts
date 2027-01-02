import { describe, expect, test } from 'bun:test'
import { type GameSuggestion, sameSuggestion } from './index'
import { groupSuggestions, type SuggestionRow } from './nearby-bars'

const row = (
  barId: string,
  startsAt: string,
  title: string,
  extra: Partial<SuggestionRow> = {}
): SuggestionRow => ({
  bar_id: barId,
  sport_id: 'futebol',
  championship: 'Brasileirão',
  starts_at: startsAt,
  participant_free_text: null,
  participant_ids: ['a', 'b'],
  title,
  match_key: title,
  ...extra
})

describe('sugestões de jogos dos bares perto', () => {
  test('o mesmo jogo em vários bares é uma sugestão só', () => {
    const got = groupSuggestions(
      [
        row('outro-1', '2026-11-08 22:00:00', 'Corinthians × Palmeiras'),
        row('outro-2', '2026-11-08 22:00:00', 'Corinthians × Palmeiras')
      ],
      { barId: 'meu', limit: 6 }
    )
    expect(got).toEqual([
      {
        key: '2026-11-08T22:00:00.000Z|Corinthians × Palmeiras',
        title: 'Corinthians × Palmeiras',
        sportId: 'futebol',
        championship: 'Brasileirão',
        startsAt: '2026-11-08T22:00:00.000Z',
        participantIds: ['a', 'b'],
        participantFreeText: null
      }
    ])
  })

  test('os times em outra ordem são o mesmo jogo', () => {
    const got = groupSuggestions(
      [
        row('outro-1', '2026-11-08 22:00:00', 'Corinthians × Palmeiras'),
        row('outro-2', '2026-11-08 22:00:00', 'Palmeiras × Corinthians', {
          match_key: 'Corinthians × Palmeiras'
        })
      ],
      { barId: 'meu', limit: 6 }
    )
    expect(got.map((g) => g.title)).toEqual(['Corinthians × Palmeiras'])
  })

  test('vale a ordem dos times que mais bares usaram', () => {
    const inverted = {
      match_key: 'Corinthians × Palmeiras',
      participant_ids: ['b', 'a']
    }
    const got = groupSuggestions(
      [
        row('outro-1', '2026-11-08 22:00:00', 'Corinthians × Palmeiras'),
        row(
          'outro-2',
          '2026-11-08 22:00:00',
          'Palmeiras × Corinthians',
          inverted
        ),
        row(
          'outro-3',
          '2026-11-08 22:00:00',
          'Palmeiras × Corinthians',
          inverted
        )
      ],
      { barId: 'meu', limit: 6 }
    )
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({
      title: 'Palmeiras × Corinthians',
      participantIds: ['b', 'a']
    })
  })

  test('o jogo que o bar já tem não volta', () => {
    const got = groupSuggestions(
      [
        row('outro', '2026-11-08 22:00:00', 'Corinthians × Palmeiras'),
        row('meu', '2026-11-08 22:00:00', 'Corinthians × Palmeiras'),
        row('outro', '2026-11-09 10:00:00', 'GP de Las Vegas', {
          participant_ids: null,
          participant_free_text: 'GP de Las Vegas'
        })
      ],
      { barId: 'meu', limit: 6 }
    )
    expect(got.map((g) => g.title)).toEqual(['GP de Las Vegas'])
    expect(got[0]).toMatchObject({
      participantIds: [],
      participantFreeText: 'GP de Las Vegas'
    })
  })

  test('o bar que corrigiu a hora não recebe o jogo de volta; outro dia é outro jogo', () => {
    const jogo = 'Corinthians × Palmeiras'
    const got = groupSuggestions(
      [
        // 7 de novembro, 23:30 em Brasília.
        row('meu', '2026-11-08 02:30:00', jogo),
        row('outro', '2026-11-07 19:00:00', jogo),
        row('outro', '2026-11-08 22:00:00', jogo)
      ],
      { barId: 'meu', limit: 6 }
    )
    expect(got.map((g) => g.startsAt)).toEqual(['2026-11-08T22:00:00.000Z'])
  })

  test('o catálogo e o bar perto com minutos de diferença são o mesmo jogo', () => {
    const jogo = (startsAt: string, title: string, participantIds: string[]) =>
      ({ startsAt, title, participantIds }) as GameSuggestion
    const catalogo = jogo('2026-11-08T22:00:00Z', 'Corinthians × Palmeiras', [
      'a',
      'b'
    ])
    const igual = (outro: GameSuggestion) => sameSuggestion(catalogo, outro)
    expect(igual(jogo('2026-11-08T22:15:00Z', 'Timão × Verdão', ['b']))).toBe(
      true
    )
    expect(
      igual(jogo('2026-11-08T22:15:00Z', 'Corinthians × Palmeiras', []))
    ).toBe(true)
    expect(igual(jogo('2026-11-08T22:00:00Z', 'Santos × Vasco', ['c']))).toBe(
      false
    )
    expect(
      igual(jogo('2026-11-11T22:00:00Z', 'Corinthians × Palmeiras', ['a', 'b']))
    ).toBe(false)
  })

  test('acima do limite ficam os que mais bares marcaram, na ordem do início', () => {
    const got = groupSuggestions(
      [
        row('x', '2026-11-08 10:00:00', 'Cedo e sozinho'),
        row('x', '2026-11-08 20:00:00', 'Tarde e cheio'),
        row('y', '2026-11-08 20:00:00', 'Tarde e cheio'),
        row('y', '2026-11-08 15:00:00', 'Meio e cheio'),
        row('z', '2026-11-08 15:00:00', 'Meio e cheio')
      ],
      { barId: 'meu', limit: 2 }
    )
    expect(got.map((g) => g.title)).toEqual(['Meio e cheio', 'Tarde e cheio'])
  })
})
