/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  type BoardBar,
  type BoardGame,
  barCount,
  barsByRadius,
  barsOfDay,
  barsOfGame,
  chosenGame,
  dayChoices,
  distance,
  distinctBars,
  gameDayLabel,
  gameRow,
  type ListChoice,
  listedBars,
  nextGameDay,
  type QuietBar,
  quietBars,
  teamGames,
  teamPlays,
  walkLabel,
  withChosenDay
} from './explore-board'

const bar = (barId: string, km: number, extra: Partial<BoardBar> = {}) =>
  ({
    barId,
    distanceKm: km,
    elite: false,
    classic: null,
    amenities: [],
    ...extra
  }) as BoardBar

const game = (
  key: string,
  startsAt: string,
  bars: BoardBar[],
  slug = 'futebol',
  title = key
) =>
  ({
    key,
    title,
    startsAt,
    endsAt: null,
    sport: { slug, name: slug },
    bars
  }) as unknown as BoardGame

const at = (iso: string) => new Date(iso).getTime()

test('fileira: sem os que acabaram, ao vivo primeiro, depois pela hora', () => {
  const games = [
    game('tarde', '2026-11-09T22:00:00Z', []),
    game('acabou', '2026-11-09T12:00:00Z', []),
    game('agora', '2026-11-09T20:00:00Z', []),
    game('nba', '2026-11-09T21:00:00Z', [], 'basquete')
  ]
  const now = at('2026-11-09T20:30:00Z')
  expect(gameRow(games, null, now).map((g) => [g.key, g.live])).toEqual([
    ['agora', true],
    ['nba', false],
    ['tarde', false]
  ])
  expect(gameRow(games, 'basquete', now).map((g) => g.key)).toEqual(['nba'])
})

test('jogo escolhido; sem escolha, nenhum ("Todos")', () => {
  const row = gameRow(
    [
      game('a', '2026-11-09T22:00:00Z', []),
      game('b', '2026-11-09T23:00:00Z', [])
    ],
    null,
    at('2026-11-09T10:00:00Z')
  )
  expect(chosenGame(row, 'b')?.key).toBe('b')
  expect(chosenGame(row, 'sumiu')).toBeUndefined()
  expect(chosenGame(row, null)).toBeUndefined()
  expect(chosenGame([], 'a')).toBeUndefined()
})

test('bares do jogo: características, Elite do clássico na frente, perto', () => {
  const [g] = gameRow(
    [
      game('a', '2026-11-09T22:00:00Z', [
        bar('longe', 3, { amenities: [1] }),
        bar('perto', 0.4, { amenities: [1] }),
        bar('classico', 2, {
          amenities: [1],
          elite: true,
          classic: { reason: 'r', ruleVersion: 1 }
        }),
        bar('sem-telao', 0.1)
      ])
    ],
    null,
    at('2026-11-09T10:00:00Z')
  )
  expect(barsOfGame(g, [1]).map((b) => b.barId)).toEqual([
    'classico',
    'perto',
    'longe'
  ])
  expect(barsOfGame(undefined, [])).toEqual([])
  expect(barCount(g ? [g, g] : [], [1])).toBe(3)
})

test('sem jogo: tira os que passam o jogo e segue as características', () => {
  const quiet = [
    { barId: 'x', distanceKm: 2, amenities: [1] },
    { barId: 'y', distanceKm: 1, amenities: [1] },
    { barId: 'z', distanceKm: 0.5, amenities: [] }
  ] as QuietBar[]
  expect(quietBars(quiet, [1], [bar('x', 2)]).map((b) => b.barId)).toEqual([
    'y'
  ])
})

test('distância como o web', () => {
  expect(distance(0.45)).toBe('450 m')
  expect(distance(0.001)).toBe('10 m')
  expect(distance(1.25)).toBe('1,3 km')
})

test('dias da fileira: hoje e os três seguintes', () => {
  expect(dayChoices('2026-11-08')).toEqual([
    { day: '2026-11-08', label: 'Hoje' },
    { day: '2026-11-09', label: 'Seg 9' },
    { day: '2026-11-10', label: 'Ter 10' },
    { day: '2026-11-11', label: 'Qua 11' }
  ])
  expect(dayChoices('2026-12-31')[1]?.day).toBe('2027-01-01')
})

describe('withChosenDay', () => {
  const days = [
    { day: '2026-11-10', label: 'Hoje' },
    { day: '2026-11-11', label: 'Qua 11' }
  ]
  test('o dia escolhido de fora entra no fim', () => {
    expect(withChosenDay(days, '2026-11-14').at(-1)).toEqual({
      day: '2026-11-14',
      label: 'Sáb 14'
    })
  })
  test('dia da fileira ou nenhum: a fileira fica igual', () => {
    expect(withChosenDay(days, '2026-11-11')).toBe(days)
    expect(withChosenDay(days, null)).toBe(days)
  })
})

describe('nextGameDay', () => {
  const days = [
    { day: '2026-12-08', games: 0 },
    { day: '2026-12-09', games: 0 },
    { day: '2026-12-10', games: 3 },
    { day: '2026-12-11', games: 1 }
  ]
  test('o primeiro dia com jogo depois do escolhido', () => {
    expect(nextGameDay(days, '2026-12-08')).toEqual({
      day: '2026-12-10',
      label: 'qui, 10'
    })
    expect(nextGameDay(days, '2026-12-10')?.day).toBe('2026-12-11')
  })
  test('sem nenhum depois, nada', () => {
    expect(nextGameDay(days, '2026-12-11')).toBeNull()
  })
})

test('jogos dos times: só os dos times, sem repetir nem os que acabaram, pela hora', () => {
  const now = at('2026-12-09T15:00:00Z')
  const hoje = [
    game('a', '2026-12-09T23:00:00Z', [], 'futebol', 'Corinthians × Palmeiras'),
    game('b', '2026-12-09T12:00:00Z', [], 'futebol', 'Santos × Corinthians'),
    game('c', '2026-12-09T22:00:00Z', [], 'futebol', 'Grêmio × Inter')
  ]
  const amanha = [
    game('a', '2026-12-09T23:00:00Z', [], 'futebol', 'Corinthians × Palmeiras'),
    game('d', '2026-12-10T19:00:00Z', [], 'futebol', 'Flamengo × Corinthians')
  ]
  expect(
    teamGames([amanha, hoje], ['Corinthians'], now).map((g) => g.key)
  ).toEqual(['a', 'd'])
  expect(teamGames([hoje], [], now)).toEqual([])
  expect(teamGames([hoje, amanha], ['Corinthians'], now, 1)).toHaveLength(1)
})

test('dia do jogo: hoje, amanhã ou o dia da semana, no relógio de Brasília', () => {
  const now = at('2026-12-09T15:00:00Z')
  // 01:00 UTC do dia 10 ainda é dia 9 em Brasília.
  expect(gameDayLabel('2026-12-10T01:00:00Z', now)).toBe('hoje')
  expect(gameDayLabel('2026-12-10T20:00:00Z', now)).toBe('amanhã')
  expect(gameDayLabel('2026-12-12T23:00:00Z', now)).toBe('sáb 12')
})

test('bares por raio: cada bar uma vez, pela distância, com as características', () => {
  const row = [
    {
      ...game('a', '2026-12-09T23:00:00Z', [bar('x', 0.8), bar('y', 4)]),
      live: false
    },
    {
      ...game('b', '2026-12-09T22:00:00Z', [bar('x', 0.8), bar('z', 12)]),
      live: false
    }
  ]
  const all = { amenities: [], liveOnly: false, game: null }
  expect(barsByRadius(row, all, [1, 3, 5, 20])).toEqual([1, 1, 2, 3])
  expect(barsByRadius(row, { ...all, amenities: [99] }, [20])).toEqual([0])
})

describe('a régua conta o que a folha lista em cada raio', () => {
  const now = at('2026-12-17T18:30:00Z')
  const board = [
    // Ao vivo, com o mesmo bar em dois jogos.
    game('vivo-1', '2026-12-17T18:00:00Z', [
      bar('zé', 4.4, { amenities: [1] }),
      bar('sujo', 3.6)
    ]),
    game('vivo-2', '2026-12-17T18:10:00Z', [
      bar('zé', 4.4, { amenities: [1] })
    ]),
    game('noite', '2026-12-17T23:00:00Z', [
      bar('perto', 2.5),
      bar('longe', 12, { amenities: [1] })
    ]),
    game('cesta', '2026-12-17T22:00:00Z', [bar('quadra', 7)], 'basquete')
  ]
  const radii = [1, 3, 5, 8, 10, 20]
  // O que a folha mostra com a régua do dia pedida naquele raio: o servidor só
  // devolve os bares do raio e os jogos que passam neles.
  const listed = (km: number, sport: string | null, choice: ListChoice) =>
    distinctBars(
      listedBars(
        gameRow(
          board
            .map((g) => ({
              ...g,
              bars: g.bars.filter((b) => b.distanceKm <= km)
            }))
            .filter((g) => g.bars.length),
          sport,
          now
        ),
        choice
      )
    )
  const all = { amenities: [], liveOnly: false, game: null }

  test('"Ao vivo": só os bares dos jogos rolando, cada um uma vez', () => {
    const row = gameRow(board, null, now)
    expect(barsByRadius(row, { ...all, liveOnly: true }, radii)).toEqual([
      0, 0, 2, 2, 2, 2
    ])
    // O jogo escolhido antes não vale no "Ao vivo".
    expect(
      barsByRadius(row, { ...all, liveOnly: true, game: 'noite' }, radii)
    ).toEqual([0, 0, 2, 2, 2, 2])
  })

  test('jogo escolhido: só os bares dele, zero onde ele não passa', () => {
    const row = gameRow(board, null, now)
    expect(barsByRadius(row, { ...all, game: 'vivo-1' }, radii)).toEqual([
      0, 0, 2, 2, 2, 2
    ])
    expect(barsByRadius(row, { ...all, game: 'noite' }, radii)).toEqual([
      0, 1, 1, 1, 1, 2
    ])
  })

  test('fora do raio o escolhido continua, sem bares; acabou ou saiu, não', () => {
    const wide = gameRow(board, null, now)
    const near = wide.filter((g) => g.key === 'noite')
    expect(chosenGame(near, 'vivo-1', wide)).toMatchObject({
      key: 'vivo-1',
      bars: []
    })
    expect(chosenGame(near, 'noite', wide)).toBe(near[0])
    expect(chosenGame(near, null, wide)).toBeUndefined()
    // Outro esporte, ou o jogo que acabou: volta ao "Todos".
    expect(
      chosenGame([], 'cesta', gameRow(board, 'futebol', now))
    ).toBeUndefined()
    expect(
      chosenGame([], 'vivo-1', gameRow(board, null, at('2026-12-18T02:00:00Z')))
    ).toBeUndefined()
  })

  test('bate com a lista em todo raio e filtro, "Ampliar" inclusive', () => {
    for (const sport of [null, 'futebol', 'basquete'])
      for (const liveOnly of [false, true])
        for (const key of [null, 'vivo-1', 'noite', 'cesta', 'saiu'])
          for (const amenities of [[], [1], [99]]) {
            const row = gameRow(board, sport, now)
            const game = chosenGame(row, key)?.key ?? null
            const choice = { amenities, liveOnly, game }
            expect(barsByRadius(row, choice, radii)).toEqual(
              radii.map((km) => listed(km, sport, choice))
            )
          }
  })
})

describe('walkLabel', () => {
  test('a pé até meia hora, a 80 m por minuto', () => {
    expect(walkLabel(0.52)).toEqual({ walk: true, label: '7 min a pé' })
    expect(walkLabel(0.01)).toEqual({ walk: true, label: '1 min a pé' })
    expect(walkLabel(2.4)).toEqual({ walk: true, label: '30 min a pé' })
  })
  test('mais longe, a distância', () => {
    expect(walkLabel(2.5)).toEqual({ walk: false, label: '2,5 km' })
  })
})

test('teamPlays compara cada lado, sem pedaço de nome', () => {
  expect(teamPlays('Corinthians × Palmeiras', 'Corinthians')).toBe(true)
  expect(teamPlays('São Paulo × Grêmio', 'gremio')).toBe(true)
  expect(teamPlays('Santos Laguna × Tigres', 'Santos')).toBe(false)
  expect(teamPlays('Internacional de Lages × Avaí', 'Internacional')).toBe(
    false
  )
  expect(teamPlays('Copa do Brasil', 'Brasil')).toBe(false)
  expect(teamPlays('Lakers × Celtics', '')).toBe(false)
})

test('"Todos": cada bar uma vez, no primeiro jogo dele, do mais perto', () => {
  const row = gameRow(
    [
      game('a', '2026-11-09T22:00:00Z', [bar('x', 3), bar('y', 1)]),
      game('b', '2026-11-09T23:00:00Z', [bar('x', 3), bar('z', 2)])
    ],
    null,
    at('2026-11-09T10:00:00Z')
  )
  expect(barsOfDay(row, []).map((b) => b.barId)).toEqual(['y', 'z', 'x'])
  // Ao vivo primeiro, mesmo mais longe.
  const live = gameRow(
    [
      game('a', '2026-11-09T09:00:00Z', [bar('longe', 4)]),
      game('b', '2026-11-09T22:00:00Z', [bar('perto', 1)])
    ],
    null,
    at('2026-11-09T10:00:00Z')
  )
  expect(barsOfDay(live, []).map((b) => b.barId)).toEqual(['longe', 'perto'])
  expect(barsOfDay([], [])).toEqual([])
})
