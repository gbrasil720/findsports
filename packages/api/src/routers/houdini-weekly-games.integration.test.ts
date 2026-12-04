import { expect, test } from 'bun:test'
import { and, eq, gte, inArray } from '@findsports_oficial/db'
import { jobRun } from '@findsports_oficial/db/schema/houdini'
import { weeklyGame } from '@findsports_oficial/db/schema/weekly-games'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { saveCatalog } from '../lib/weekly-games/catalog'
import { brasiliaWeekOf } from '../lib/weekly-games/merge'
import { contextFor, load, seedBar } from './integration-seed'

/**
 * Jogos da semana no Houdini: a contagem de bares que publicaram cada jogo,
 * os campeonatos da última montagem, e o canal conferido à mão, que fica no
 * Grimório e que a rotina não regrava.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

// Hora cheia: o jogo do bar e o do catálogo têm o mesmo início.
const startsAt = new Date(
  Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3_600_000
)

integrationTest(
  'overview conta os bares, lê os campeonatos e confirmChannels conserva o conferido',
  async () => {
    const tag = crypto.randomUUID().slice(0, 8)
    const title = `Casa ${tag} × Fora ${tag}`
    const seeded = await seedBar('pro', 'active', null)
    const { db, appRouter } = await load()
    const adminId = crypto.randomUUID()
    const admin = appRouter.createCaller(contextFor(adminId, 'admin'))
    const week = brasiliaWeekOf(new Date())
    const desde = new Date()
    const gameIds: string[] = []
    try {
      await seeded.seedGame({
        participantFreeText: title,
        startsAt,
        publishedAt: new Date()
      })
      const [ev] = await db.query.event.findMany({
        where: (e, o) => o.eq(e.barId, seeded.barId),
        columns: { sportId: true }
      })
      const sportId = ev?.sportId as string
      const [row] = await db
        .insert(weeklyGame)
        .values({
          weekStart: week.monday,
          key: `chave-${tag}`,
          sportId,
          championship: `Liga ${tag}`,
          title,
          startsAt,
          channels: ['ESPN', 'Disney+'],
          channelConfirmed: false,
          sources: [
            {
              kind: 'search',
              url: 'https://jogos.example/rodada',
              channels: ['ESPN', 'Disney+']
            }
          ]
        })
        .returning({ id: weeklyGame.id })
      const id = row?.id as string
      gameIds.push(id)

      // A montagem desta semana grava o resultado por campeonato.
      await db.insert(jobRun).values({
        job: 'weekly_games',
        trigger: 'houdini',
        startedAt: new Date(),
        ok: true,
        result: {
          mode: 'catalog',
          weekStart: week.monday,
          games: 1,
          byChampionship: [
            {
              sportId,
              sport: 'MMA',
              championship: `Liga ${tag}`,
              bars: 3,
              always: false,
              footballData: false,
              games: 0,
              searchGames: 0,
              pages: 4,
              skippedPages: 0,
              error: '7003: User Input Error'
            }
          ]
        }
      })

      const before = await admin.houdini.jogosDaSemana.overview()
      expect(before.games.find((g) => g.id === id)).toMatchObject({
        bars: 1,
        channelConfirmed: false
      })
      expect(before.championships?.[0]).toMatchObject({
        championship: `Liga ${tag}`,
        pages: 4,
        error: '7003: User Input Error'
      })
      expect(before.runs[0]).toMatchObject({
        mode: 'catalog',
        outcome: 'ok',
        trigger: 'houdini'
      })

      // "Trocar canais": grava, confirma e fica no Grimório.
      await admin.houdini.jogosDaSemana.confirmChannels({
        id,
        channels: [' Globo ', 'Globo', 'Premiere']
      })
      const [saved] = await db
        .select()
        .from(weeklyGame)
        .where(eq(weeklyGame.id, id))
      expect(saved).toMatchObject({
        channels: ['Globo', 'Premiere'],
        channelConfirmed: true
      })
      expect(saved?.sources.at(-1)).toMatchObject({
        kind: 'houdini',
        channels: ['Globo', 'Premiere'],
        by: 'Conta admin'
      })
      const { entries } = await admin.grimorio.list({
        targetType: 'weekly_game',
        targetId: id
      })
      expect(entries[0]).toMatchObject({
        kind: 'weekly_game.confirm_channels',
        actorId: adminId,
        before: { channels: ['ESPN', 'Disney+'], channelConfirmed: false },
        after: { channels: ['Globo', 'Premiere'], channelConfirmed: true }
      })

      // A próxima montagem acha outro canal: o conferido fica.
      await saveCatalog(week.monday, [
        {
          key: `chave-${tag}`,
          sportId,
          championship: `Liga ${tag}`,
          name: title,
          day: week.today,
          startsAt,
          sides: null,
          channels: ['Star+'],
          channelConfirmed: false,
          sources: [
            {
              kind: 'search',
              url: 'https://outra.example',
              channels: ['Star+']
            }
          ]
        }
      ])
      const [after] = await db
        .select()
        .from(weeklyGame)
        .where(eq(weeklyGame.id, id))
      expect(after).toMatchObject({
        channels: ['Globo', 'Premiere'],
        channelConfirmed: true
      })
      expect(after?.sources.some((s) => s.kind === 'houdini')).toBe(true)

      await expect(
        admin.houdini.jogosDaSemana.confirmChannels({
          id: 'nao-existe',
          channels: ['Globo']
        })
      ).rejects.toThrow('Esse jogo não está mais no catálogo.')
    } finally {
      await db.delete(weeklyGame).where(inArray(weeklyGame.id, gameIds))
      await db
        .delete(jobRun)
        .where(
          and(eq(jobRun.job, 'weekly_games'), gte(jobRun.startedAt, desde))
        )
      await seeded.cleanup()
    }
  }
)

integrationTest('jogos da semana do Houdini é só de admin', async () => {
  const { appRouter } = await load()
  const caller = appRouter.createCaller(contextFor(crypto.randomUUID(), 'pub'))
  await expect(caller.houdini.jogosDaSemana.overview()).rejects.toThrow()
  await expect(
    caller.houdini.jogosDaSemana.confirmChannels({
      id: 'x',
      channels: ['Globo']
    })
  ).rejects.toThrow()
})
