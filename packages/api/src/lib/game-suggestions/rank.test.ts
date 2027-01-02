import { describe, expect, test } from 'bun:test'
import {
  barHistory,
  brasiliaSlot,
  type CatalogCandidate,
  rankCatalogGames,
  reasonFor
} from './rank'

const game = (
  id: string,
  startsAt: string,
  extra: Partial<CatalogCandidate> = {}
): CatalogCandidate => ({
  id,
  sportId: 'futebol',
  championship: 'Premier League',
  title: id,
  startsAt: new Date(startsAt),
  homeTeamId: null,
  awayTeamId: null,
  channels: [],
  channelConfirmed: false,
  fans: 0,
  barsInNeighborhood: 0,
  classic: false,
  ...extra
})

// Quartas às 21:30 de Brasília (00:30 UTC de quinta).
const wednesdays = ['2026-10-22T00:30:00Z', '2026-10-29T00:30:00Z'].map(
  (at) => ({
    sportId: 'futebol',
    championship: 'Brasileirão Série A',
    startsAt: new Date(at),
    teams: [{ id: 'fla', name: 'Flamengo' }]
  })
)

describe('sugestões do catálogo: ordem e motivo', () => {
  test('dia e hora de Brasília, não UTC', () => {
    expect(brasiliaSlot(new Date('2026-11-19T00:30:00Z'))).toEqual({
      weekday: 3,
      hour: 21
    })
  })

  test('time e campeonato do histórico vêm antes; o primeiro é o destaque', () => {
    const history = barHistory(wednesdays)
    const ranked = rankCatalogGames(
      history,
      [
        game('Sem nada', '2026-11-15T15:00:00Z', { sportId: 'outro' }),
        game('Campeonato', '2026-11-16T15:00:00Z', {
          championship: 'brasileirao serie a'
        }),
        game('Time', '2026-11-17T15:00:00Z', {
          championship: 'Copa do Brasil',
          homeTeamId: 'fla',
          awayTeamId: 'pal'
        })
      ],
      2
    )
    expect(ranked.map((g) => [g.title, g.featured])).toEqual([
      ['Time', true],
      ['Campeonato', false]
    ])
    expect(ranked[0]?.reason).toBe('Você já passou 2 jogos do Flamengo')
    expect(ranked[1]?.reason).toBe('Você costuma passar brasileirao serie a')
  })

  test('o histórico conta as variações do mesmo campeonato (WEB-581)', () => {
    const history = barHistory([
      {
        ...(wednesdays[0] as (typeof wednesdays)[number]),
        championship: 'Final - Copa do Brasil',
        teams: []
      },
      {
        ...(wednesdays[1] as (typeof wednesdays)[number]),
        championship: 'Copa do Brasil',
        teams: []
      }
    ])
    expect(
      reasonFor(
        history,
        game('Final', '2026-11-16T15:00:00Z', {
          championship: 'Copa do Brasil'
        })
      )
    ).toBe('Você costuma passar Copa do Brasil')
  })

  test('time da casa vem antes do histórico e vira "Seu time"', () => {
    const history = barHistory(wednesdays, new Map([['pal', 'Palmeiras']]))
    const [first, second] = rankCatalogGames(
      history,
      [
        game('Do histórico', '2026-11-15T15:00:00Z', { homeTeamId: 'fla' }),
        game('Da casa', '2026-11-16T15:00:00Z', {
          homeTeamId: 'sao',
          awayTeamId: 'pal',
          barsInNeighborhood: 2
        })
      ],
      2
    )
    expect(first?.title).toBe('Da casa')
    expect(first?.houseTeam).toBe('Palmeiras')
    expect(first?.reason).toBe('Do Palmeiras, que você marcou')
    expect(second?.houseTeam).toBeNull()
    expect(
      reasonFor(
        history,
        game('Sozinho', '2026-11-17T15:00:00Z', { awayTeamId: 'pal' })
      )
    ).toBe('Do Palmeiras, que você marcou, e ninguém do bairro passa ainda')
  })

  test('torcedores abaixo de 10 não saem', () => {
    const history = barHistory([])
    const [many, few] = rankCatalogGames(
      history,
      [
        game('Poucos', '2026-11-15T15:00:00Z', { fans: 9 }),
        game('Muitos', '2026-11-15T16:00:00Z', { fans: 120 })
      ],
      5
    ).sort((a, b) => a.title.localeCompare(b.title))
    expect(many?.fansInCity).toBe(120)
    expect(few?.fansInCity).toBeNull()
  })

  test('bairro cheio pesa contra; vazio vira motivo', () => {
    const history = barHistory([])
    const [first] = rankCatalogGames(
      history,
      [
        game('Concorrido', '2026-11-15T15:00:00Z', { barsInNeighborhood: 3 }),
        game('Sozinho', '2026-11-15T16:00:00Z')
      ],
      2
    )
    expect(first?.title).toBe('Sozinho')
    expect(first?.reason).toBe('Seria o único do bairro')
  })

  test('dia e hora em que o bar costuma ter jogo', () => {
    const history = barHistory(
      wednesdays.map((w) => ({ ...w, championship: 'Outro', teams: [] }))
    )
    expect(
      reasonFor(
        history,
        game('Quarta', '2026-11-19T00:00:00Z', { barsInNeighborhood: 2 })
      )
    ).toBe('Seu bar costuma ter jogo às quartas por volta das 21h')
    expect(
      reasonFor(
        history,
        game('Domingo', '2026-11-15T15:00:00Z', { barsInNeighborhood: 2 })
      )
    ).toBeNull()
  })

  test('bar novo: seleção, depois clube brasileiro e TV aberta, antes da hora', () => {
    const ranked = rankCatalogGames(
      barHistory([]),
      [
        game('Magic × Jazz', '2026-11-12T02:00:00Z', {
          sportId: 'basquete',
          championship: 'NBA',
          channels: ['NBA League Pass']
        }),
        game('Mirassol × Atlético-MG', '2026-11-14T21:30:00Z', {
          championship: 'Brasileirão série A',
          channels: ['Prime Video']
        }),
        game('Argentina × Uruguai', '2026-11-13T23:00:00Z', {
          championship: 'Amistoso FIFA',
          channels: ['SporTV']
        }),
        game('Japão × Brasil', '2026-11-14T10:15:00Z', {
          championship: 'Amistoso FIFA',
          channels: ['Globo', 'SporTV']
        })
      ],
      4
    )
    expect(ranked.map((g) => g.id)).toEqual([
      'Japão × Brasil',
      'Mirassol × Atlético-MG',
      'Magic × Jazz',
      'Argentina × Uruguai'
    ])
    expect(ranked[0]?.featured).toBe(true)
  })

  test('bar novo em semana de Paulistão: a NFL é o quarto jogo e não some', () => {
    const week = [
      ...Array.from({ length: 12 }, (_, i) =>
        game(`Paulistão ${i}`, `2027-01-13T${10 + i}:00:00Z`, {
          championship: 'Paulistão'
        })
      ),
      ...[0, 1, 2].map((i) =>
        game(`NFL ${i}`, `2027-01-16T${20 + i}:00:00Z`, {
          sportId: 'futebol-americano',
          championship: 'NFL'
        })
      )
    ]
    const ids = (list: { id: string }[]) => list.map((g) => g.id)
    expect(ids(rankCatalogGames(barHistory([]), week, 10))).toEqual([
      'Paulistão 0',
      'Paulistão 1',
      'Paulistão 2',
      'NFL 0',
      'NFL 1',
      'Paulistão 3',
      'Paulistão 4',
      'Paulistão 5',
      'Paulistão 6',
      'Paulistão 7'
    ])
    // Sem jogo da NFL na semana, nada muda.
    const semNfl = week.slice(0, 12)
    expect(ids(rankCatalogGames(barHistory([]), semNfl, 4))).toEqual(
      ids(semNfl).slice(0, 4)
    )
    // Bar com histórico segue só pela nota dele.
    expect(
      rankCatalogGames(barHistory(wednesdays), week, 10).filter(
        (g) => g.championship === 'NFL'
      )
    ).toHaveLength(0)
  })

  test('bar com histórico não ganha o empurrão do bar novo', () => {
    const ranked = rankCatalogGames(
      barHistory(wednesdays),
      [
        game('Japão × Brasil', '2026-11-14T10:15:00Z', {
          championship: 'Amistoso FIFA',
          channels: ['Globo']
        }),
        game('Fla', '2026-11-15T15:00:00Z', {
          championship: 'Copa do Brasil',
          homeTeamId: 'fla'
        })
      ],
      2
    )
    expect(ranked[0]?.id).toBe('Fla')
  })

  test('clássico passa o time do histórico, mas não o time da casa', () => {
    const fla = game('Fla × Bahia', '2026-11-15T15:00:00Z', {
      championship: 'Copa do Brasil',
      homeTeamId: 'fla',
      awayTeamId: 'bah'
    })
    const derby = game('Corinthians × Palmeiras', '2026-11-16T15:00:00Z', {
      championship: 'Copa do Brasil',
      homeTeamId: 'cor',
      awayTeamId: 'pal',
      classic: true
    })
    const pelaHistoria = rankCatalogGames(
      barHistory(wednesdays),
      [fla, derby],
      2
    )
    expect(pelaHistoria.map((g) => g.id)).toEqual([derby.id, fla.id])
    expect(pelaHistoria[0]?.classic).toBe(true)

    const daCasa = rankCatalogGames(
      barHistory(wednesdays, new Map([['fla', 'Flamengo']])),
      [fla, derby],
      2
    )
    expect(daCasa.map((g) => g.id)).toEqual([fla.id, derby.id])
  })
})
