import { expect, test } from 'bun:test'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { inAMonth, load, seedBar } from './integration-seed'

/**
 * A régua do Explorar do web (`pubs.gameBoard`, WEB-501): aberta, o mesmo
 * jogo em dois bares é um jogo com dois bares, a oferta só sai do Elite e bar
 * fora do ar não entra.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest(
  'agrupa o jogo do dia pelos bares que o passam, sem sessão',
  async () => {
    const { appRouter } = await load()
    const mark = crypto.randomUUID().slice(0, 8)
    const startsAt = new Date(Date.now() + 60 * 60_000)
    const elite = await seedBar('elite', 'active', inAMonth(), {
      houseOffer: `Chopp ${mark}`
    })
    const starter = await seedBar('starter', 'active', inAMonth(), {
      houseOffer: `Não sai ${mark}`
    })
    const fora = await seedBar('elite', 'active', inAMonth(), {
      isActive: false
    })
    try {
      const jogo = { startsAt, participantFreeText: `Final ${mark}` }
      await elite.seedGame(jogo)
      await starter.seedGame(jogo)
      await fora.seedGame(jogo)
      await elite.seedGame({
        startsAt: new Date(startsAt.getTime() + 26 * 3_600_000),
        participantFreeText: `Amanhã ${mark}`
      })

      const caller = appRouter.createCaller({
        auth: null,
        session: null,
        clientIp: '127.0.0.1'
      })
      const board = await caller.pubs.gameBoard({
        lat: -23.55052,
        lng: -46.633308,
        radiusKm: 1,
        day: brasiliaDay(startsAt)
      })
      const meus = board.games.filter((game) => game.title.includes(mark))

      expect(meus.map((game) => game.title)).toEqual([`Final ${mark}`])
      const bares = meus[0]?.bars ?? []
      expect(bares.map((b) => b.barId).sort()).toEqual(
        [elite.barId, starter.barId].sort()
      )
      expect(bares.find((b) => b.barId === elite.barId)?.offer).toBe(
        `Chopp ${mark}`
      )
      expect(bares.find((b) => b.barId === starter.barId)?.offer).toBeNull()
      expect(bares.every((b) => b.going === null)).toBe(true)
    } finally {
      await elite.cleanup()
      await starter.cleanup()
      await fora.cleanup()
    }
  }
)

integrationTest(
  'jogo clássico sai marcado na régua, para o Elite ir na frente',
  async () => {
    const { db, appRouter } = await load()
    const { sport, team, eventParticipants } = await import(
      '@findsports_oficial/db/schema/platform'
    )
    const { inArray } = await import('@findsports_oficial/db')
    const startsAt = new Date(Date.now() + 90 * 60_000)
    const sportId = crypto.randomUUID()
    const elite = await seedBar('elite', 'active', inAMonth())
    try {
      await db.insert(sport).values({
        id: sportId,
        name: `Futebol ${sportId}`,
        slug: `game-board-${sportId}`
      })
      await db
        .insert(team)
        .values([
          { sportId, name: 'Flamengo', slug: 'flamengo', country: 'BR' },
          { sportId, name: 'Fluminense', slug: 'fluminense', country: 'BR' }
        ])
        .onConflictDoNothing()
      const times = await db.query.team.findMany({
        where: (t, { inArray: dentro }) =>
          dentro(t.slug, ['flamengo', 'fluminense']),
        columns: { id: true }
      })
      const classico = await elite.seedGame({ startsAt })
      const comum = await elite.seedGame({
        startsAt,
        participantFreeText: `Treino ${crypto.randomUUID().slice(0, 6)}`
      })
      await db
        .insert(eventParticipants)
        .values(times.map((t) => ({ eventId: classico, teamId: t.id })))

      const caller = appRouter.createCaller({
        auth: null,
        session: null,
        clientIp: '127.0.0.1'
      })
      const board = await caller.pubs.gameBoard({
        lat: -23.55052,
        lng: -46.633308,
        // Outro raio: a régua guarda 60 s por ponto e raio, e o teste de cima
        // já leu este ponto.
        radiusKm: 2,
        day: brasiliaDay(startsAt)
      })
      const bares = board.games.flatMap((game) => game.bars)
      expect(
        bares.find((bar) => bar.eventId === classico)?.classic
      ).toMatchObject({ reason: expect.any(String) })
      expect(bares.find((bar) => bar.eventId === comum)?.classic).toBeNull()
      await db
        .delete(eventParticipants)
        .where(inArray(eventParticipants.eventId, [classico]))
    } finally {
      await elite.cleanup()
      const { eq } = await import('@findsports_oficial/db')
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

integrationTest(
  'jogo de ontem que segue rolando conta em hoje, na régua e nos dias',
  async () => {
    const { appRouter } = await load()
    // Um ponto só deste teste.
    const ponto = { lat: -24.9, lng: -48.1, radiusKm: 1 as const }
    const hoje = brasiliaDay(new Date())
    const ontem = brasiliaDayStart(hoje).getTime() - 90 * 60_000
    const at = {
      latitude: ponto.lat.toFixed(8),
      longitude: ponto.lng.toFixed(8)
    }
    const rolando = await seedBar('starter', 'active', inAMonth(), at)
    const acabou = await seedBar('starter', 'active', inAMonth(), at)
    try {
      const eventId = await rolando.seedGame({
        startsAt: new Date(ontem),
        endsAt: new Date(Date.now() + 3_600_000)
      })
      await acabou.seedGame({
        startsAt: new Date(ontem),
        endsAt: new Date(ontem + 60 * 60_000)
      })
      const { pubs } = appRouter.createCaller({
        auth: null,
        session: null,
        clientIp: '127.0.0.1'
      })
      const board = await pubs.gameBoard({ ...ponto, day: hoje })
      expect(board.games.flatMap((g) => g.bars.map((b) => b.eventId))).toEqual([
        eventId
      ])
      const semJogo = await pubs.barsWithoutGame({ ...ponto, day: hoje })
      expect(semJogo.map((b) => b.barId)).toEqual([acabou.barId])
      const dias = await pubs.gameDays(ponto)
      expect(dias.map((d) => d.games)).toEqual([1, 0, 0, 0, 0, 0, 0])
      expect(await pubs.countTodayNear(ponto)).toEqual({ bars: 1 })
    } finally {
      await rolando.cleanup()
      await acabou.cleanup()
    }
  }
)
