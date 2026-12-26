import { expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { brasiliaDayStart } from '@findsports_oficial/db/event-window'
import { sport, team } from '@findsports_oficial/db/schema/platform'
import { weeklyGame } from '@findsports_oficial/db/schema/weekly-games'
import { TEAM_COLORS } from '@findsports_oficial/db/team-colors'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { loadGamesOfDay } from '../lib/games-of-day'
import { load } from './integration-seed'

/**
 * "Jogos de hoje" do Explorar do web (`pubs.gamesOfDay`, WEB-578): os jogos do
 * dia de Brasília sem repetir, os lados do confronto e o próximo dia com jogo.
 * Datas de 2031, longe de qualquer outro teste (`weekly_game` é global).
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

/** O instante de "HH:MM" no dia `day` de Brasília. */
const at = (day: string, h: number, m = 0) =>
  new Date(brasiliaDayStart(day).getTime() + (h * 60 + m) * 60_000)

integrationTest('os jogos do dia e o próximo dia, sem sessão', async () => {
  const { db, appRouter } = await load()
  const mark = crypto.randomUUID().slice(0, 8)
  const sportId = crypto.randomUUID()
  const homeId = crypto.randomUUID()
  const awayId = crypto.randomUUID()
  await db
    .insert(sport)
    .values({ id: sportId, name: `Esporte ${mark}`, slug: `esporte-${mark}` })
  // Uma chave só deste teste: `catalog_key` é única, e o banco pode já ter o catálogo.
  const catalogKey = `teste-${mark}`
  TEAM_COLORS[catalogKey] = ['TST', '#c8102e', '#12120f']
  await db.insert(team).values(
    [homeId, awayId].map((id, i) => ({
      id,
      sportId,
      name: `Time ${i} ${mark}`,
      slug: `time-${i}-${mark}`,
      catalogKey: i ? null : catalogKey
    }))
  )
  const game = (name: string, startsAt: Date, over = {}) => ({
    weekStart: '2031-03-10',
    key: `${mark}-${name}`,
    sportId,
    championship: 'Copa do Nordeste',
    title: `${name} × Visitante`,
    startsAt,
    ...over
  })
  const caller = appRouter.createCaller({
    auth: null,
    session: null,
    clientIp: '127.0.0.1'
  })
  try {
    await db.insert(weeklyGame).values([
      // 23:30 de Brasília já é o dia seguinte em UTC.
      game('tarde', at('2031-03-12', 23, 30)),
      game('catalogo', at('2031-03-12', 16), {
        title: `Time 0 ${mark} × Time 1 ${mark}`,
        homeTeamId: homeId,
        awayTeamId: awayId
      }),
      game('corrida', at('2031-03-12', 10), { title: 'GP de exemplo' }),
      // O mesmo jogo lido em outra semana, mais velho.
      game('tarde', at('2031-03-12', 21), {
        weekStart: '2031-03-03',
        updatedAt: new Date('2020-01-01T00:00:00Z')
      }),
      game('vespera', at('2031-03-11', 23, 59)),
      game('proximo', at('2031-03-15', 0, 0))
    ])

    const dia = await caller.pubs.gamesOfDay({ day: '2031-03-12' })
    expect(dia.games).toEqual([
      {
        key: `${mark}-corrida`,
        title: 'GP de exemplo',
        sides: null,
        badges: [null, null],
        championship: 'Copa do Nordeste',
        startsAt: '2031-03-12T13:00:00.000Z'
      },
      {
        key: `${mark}-catalogo`,
        title: `Time 0 ${mark} × Time 1 ${mark}`,
        sides: [`Time 0 ${mark}`, `Time 1 ${mark}`],
        // O segundo time não tem cor cadastrada.
        badges: [
          { code: 'TST', main: '#c8102e', stripe: '#12120f', ink: '#ffffff' },
          null
        ],
        championship: 'Copa do Nordeste',
        startsAt: '2031-03-12T19:00:00.000Z'
      },
      {
        key: `${mark}-tarde`,
        title: 'tarde × Visitante',
        sides: ['tarde', 'Visitante'],
        badges: [null, null],
        championship: 'Copa do Nordeste',
        startsAt: '2031-03-13T02:30:00.000Z'
      }
    ])
    expect(dia.nextDay).toBe('2031-03-15')

    // Sem jogo no dia: o próximo em até 7 dias; além disso, nenhum.
    expect(await caller.pubs.gamesOfDay({ day: '2031-03-08' })).toEqual({
      games: [],
      nextDay: '2031-03-11'
    })
    expect(await caller.pubs.gamesOfDay({ day: '2031-03-03' })).toEqual({
      games: [],
      nextDay: null
    })

    // Hoje, à 00:30: o das 22:30 da véspera ainda rola, então aparece. Às
    // 3h já acabou, e a véspera não faz o dia "ter tido jogo".
    await db
      .insert(weeklyGame)
      .values(game('madrugada', at('2031-03-12', 22, 30)))
    const naMadrugada = async (now: Date) =>
      (await loadGamesOfDay('2031-03-13', now)).games.map((g) => g.key)
    expect(await naMadrugada(at('2031-03-13', 0, 30))).toEqual([
      `${mark}-madrugada`,
      `${mark}-tarde`
    ])
    expect(await naMadrugada(at('2031-03-13', 3))).toEqual([])
    // Visto de outro dia, o dia 13 não tem jogo.
    expect(await naMadrugada(at('2031-03-12', 23, 45))).toEqual([])

    await expect(
      caller.pubs.gamesOfDay({ day: '2031-02-31' })
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  } finally {
    delete TEAM_COLORS[catalogKey]
    await db.delete(weeklyGame).where(eq(weeklyGame.sportId, sportId))
    await db.delete(team).where(inArray(team.id, [homeId, awayId]))
    await db.delete(sport).where(eq(sport.id, sportId))
  }
})
