import { describe, expect, test } from 'bun:test'
import {
  BudgetStop,
  brasiliaStart,
  brasiliaWeekOf,
  capScope,
  createBudget,
  type FoundGame,
  gameKey,
  hourInPage,
  mergeChampionships,
  mergeGames,
  normalizeChannels,
  splitSides,
  withoutClubAffixes
} from './merge'

const found = (
  name: string,
  channels: string[],
  url: string | null,
  extra: Partial<FoundGame> = {}
): FoundGame => ({
  sportId: 'futebol',
  championship: 'Brasileirão Série A',
  name,
  day: '2026-11-18',
  startsAt: new Date('2026-11-18T23:30:00Z'),
  channels,
  source: { kind: url ? 'search' : 'football-data', url, channels: [] },
  ...extra
})

describe('jogos da semana: contas puras', () => {
  test('semana de Brasília: segunda a domingo, mesmo perto da meia-noite UTC', () => {
    // Domingo 23:30 em Brasília é segunda 02:30 UTC.
    const week = brasiliaWeekOf(new Date('2026-11-16T02:30:00Z'))
    expect(week.monday).toBe('2026-11-09')
    expect(week.days).toHaveLength(7)
    expect(week.days.at(-1)).toBe('2026-11-15')
    expect(week.weekday).toBe(0)
    expect(brasiliaWeekOf(new Date('2026-11-19T12:00:00Z')).weekday).toBe(4)
  })

  test('hora de Brasília vira UTC; hora inválida é nula', () => {
    expect(brasiliaStart('2026-11-18', '20:30')?.toISOString()).toBe(
      '2026-11-18T23:30:00.000Z'
    )
    expect(brasiliaStart('2026-11-18', '25:00')).toBeNull()
    expect(brasiliaStart('2026-11-18', 'à noite')).toBeNull()
  })

  test('chave: mando invertido, acento e sufixo não mudam o jogo', () => {
    expect(gameKey('2026-11-18', 'Flamengo x Athletico-PR')).toBe(
      gameKey('2026-11-18', 'Athletico Paranaense × CR Flamengo')
    )
    expect(gameKey('2026-11-18', 'São Paulo vs Fluminense')).toBe(
      gameKey('2026-11-18', 'Sao Paulo FC x Fluminense')
    )
    expect(gameKey('2026-11-18', 'A x B')).not.toBe(
      gameKey('2026-11-19', 'A x B')
    )
    expect(splitSides('GP de Las Vegas')).toBeNull()
  })

  test('NFL: a chave é o apelido do time, não a cidade', () => {
    const day = '2027-01-10'
    expect(gameKey(day, 'Kansas City Chiefs x Buffalo Bills')).toBe(
      gameKey(day, 'Bills × Chiefs')
    )
    expect(gameKey(day, 'San Francisco 49ers vs Tampa Bay Buccaneers')).toBe(
      gameKey(day, 'Bucs x Niners')
    )
    const nfl = (name: string, channels: string[] = []) =>
      found(name, channels, `https://nfl.example/${channels.length}`, {
        sportId: 'nfl',
        championship: 'NFL'
      })
    // Domingo à tarde: dois times de Nova York e dois de Los Angeles jogam na
    // mesma hora, e são quatro jogos.
    const names = [
      'New York Jets x New England Patriots',
      'Dallas Cowboys x New York Giants',
      'Los Angeles Rams x Seattle Seahawks',
      'Denver Broncos x Los Angeles Chargers'
    ]
    expect(mergeGames(names.map((n) => nfl(n))).map((g) => g.name)).toEqual(
      names
    )
    // A segunda página escreve só o apelido: o mesmo jogo, com o canal somado.
    const joined = mergeGames([
      nfl('Kansas City Chiefs x Buffalo Bills'),
      nfl('Chiefs x Bills', ['ESPN'])
    ])
    expect(joined).toHaveLength(1)
    expect(joined[0]?.channels).toEqual(['ESPN'])
  })

  test('o corte do escopo tira os de menos bares, nunca os de sempre', () => {
    const scope = [
      { name: 'Premier League', always: false },
      { name: 'Brasileirão Série A', always: true },
      { name: 'NBA', always: false },
      { name: 'Série B', always: false },
      { name: 'Paulistão', always: true },
      { name: 'NFL', always: true }
    ]
    expect(capScope(scope, 4).map((s) => s.name)).toEqual([
      'Premier League',
      'Brasileirão Série A',
      'Paulistão',
      'NFL'
    ])
    expect(capScope(scope, 15)).toEqual(scope)
  })

  test('variações do mesmo campeonato contam como um só, cada bar uma vez', () => {
    const row = (championship: string, barIds: string[], sportId = 'f') => ({
      sportId,
      sport: 'Futebol',
      championship,
      barIds
    })
    expect(
      mergeChampionships([
        row('Final - Copa do Brasil', ['a', 'b', 'c']),
        row('NBA', ['a', 'b', 'c'], 'b'),
        row('Copa do Brasil', ['a', 'd']),
        row('Mundial de Clubes', ['a']),
        row('FIFA Intercontinental cup', ['a', 'b'])
      ]).map((c) => [c.championship, c.bars])
    ).toEqual([
      ['Copa do Brasil', 4],
      ['NBA', 3],
      ['FIFA Intercontinental cup', 2]
    ])
  })

  test('canais: nome único, junta e tira o que não é canal', () => {
    expect(
      normalizeChannels([
        'Amazon',
        'ESPN/Disney+',
        'ESPN4',
        'sportv 2',
        'TV aberta',
        'GE TV',
        'Prime Video',
        'Caze TV',
        'Canal Novo'
      ])
    ).toEqual([
      'Prime Video',
      'ESPN',
      'Disney+',
      'SporTV',
      'GE TV',
      'CazéTV',
      'Canal Novo'
    ])
  })

  test('junção: hora do primeiro, canais somados, fontes guardadas', () => {
    const [game, ...rest] = mergeGames([
      found('Vasco x Palmeiras', [], null),
      found('Vasco da Gama x Palmeiras', ['Globo', 'SporTV'], 'https://a', {
        startsAt: new Date('2026-11-18T22:30:00Z')
      }),
      found('Vasco x Palmeiras', ['GE TV', 'Globo'], 'https://b')
    ])
    expect(rest).toHaveLength(0)
    expect(game?.startsAt.toISOString()).toBe('2026-11-18T23:30:00.000Z')
    expect(game?.channels).toEqual(['Globo', 'SporTV', 'GE TV'])
    expect(game?.sources.map((s) => s.url)).toEqual([
      null,
      'https://a',
      'https://b'
    ])
    expect(game?.channelConfirmed).toBe(true)
  })

  test('mesmo início e um lado igual é o mesmo jogo, mesmo com o outro escrito diferente', () => {
    const games = mergeGames([
      found('Mirassol x CA Mineiro', [], null),
      found('Mirassol x Atlético-MG', ['Prime Video'], 'https://a')
    ])
    expect(games).toHaveLength(1)
    expect(games[0]?.channels).toEqual(['Prime Video'])
  })

  test('na mesma hora, times de nome parecido são jogos diferentes', () => {
    // Do mesmo calendário: a última rodada da Champions é toda no mesmo horário.
    const champions = [
      'Bayern München x PSV',
      'Villarreal x Bayer 04 Leverkusen',
      'Manchester United x Inter',
      'Porto x Manchester City'
    ]
    const games = mergeGames([
      ...champions.map((name) => found(name, [], null)),
      // A página escreve um lado de outro jeito: soma no jogo certo.
      found('Man City x Porto', ['TNT Sports'], 'https://a')
    ])
    expect(games.map((g) => g.name)).toEqual(champions)
    expect(games.map((g) => g.channels)).toEqual([[], [], [], ['TNT Sports']])
    // De campeonatos diferentes: a Portuguesa de São Paulo e a do Rio.
    expect(
      mergeGames([
        found('Portuguesa x Palmeiras', [], 'https://sp', {
          championship: 'Paulistão'
        }),
        found('Flamengo x Portuguesa-RJ', [], 'https://rj', {
          championship: 'Campeonato Carioca'
        })
      ])
    ).toHaveLength(2)
  })

  test('sigla de clube na ponta sai para casar com o catálogo', () => {
    expect(withoutClubAffixes('CR Vasco da Gama')).toBe('vasco da gama')
    expect(withoutClubAffixes('Chapecoense AF')).toBe('chapecoense')
    expect(withoutClubAffixes('Atlético-MG')).toBe('atletico-mg')
  })

  test('lista da competição inteira não confirma o canal', () => {
    const all = ['Premiere', 'Disney+', 'GE TV']
    const games = mergeGames([
      found('Goiás x Ponte Preta', all, 'https://agregador'),
      found('Avaí x Londrina', all, 'https://agregador'),
      found('Ceará x Remo', all, 'https://agregador'),
      found('Náutico x Paysandu', ['Premiere'], 'https://oficial')
    ])
    expect(games.map((g) => g.channelConfirmed)).toEqual([
      false,
      false,
      false,
      true
    ])
    // Jogo sem canal nunca é confirmado.
    expect(
      mergeGames([found('C x D', [], 'https://x')])[0]?.channelConfirmed
    ).toBe(false)
  })

  test('hora tem de estar escrita na página', () => {
    expect(hourInPage('Flamengo x Bahia, 20h30, no Maracanã', '20:30')).toBe(
      true
    )
    expect(hourInPage('às 9h, horário de Brasília', '09:00')).toBe(true)
    expect(hourInPage('às 21:00', '21:00')).toBe(true)
    expect(hourInPage('às 18h30', '20:30')).toBe(false)
  })

  test('teto: o pior caso precisa caber; o gasto real soma', () => {
    const budget = createBudget(1, 0.9)
    budget.guard(0.05)
    budget.add(0.04)
    expect(budget.runUsd).toBeCloseTo(0.04)
    expect(budget.monthUsd).toBeCloseTo(0.94)
    expect(() => budget.guard(0.07)).toThrow(BudgetStop)
  })
})
