import { expect, test } from 'bun:test'
import { inArray } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  bar,
  event,
  eventParticipants,
  sport,
  team
} from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { load } from './integration-seed'

/**
 * A agenda do dia que a splash do app mostra (`pubs.todayGames`): aberta, só
 * de bar no ar, só de hoje, e o mesmo jogo em dois bares conta uma vez, com
 * os dois bares na contagem.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const HOUR = 3_600_000

integrationTest(
  'devolve os jogos de hoje dos bares no ar, uma vez cada, sem sessão',
  async () => {
    const { db, appRouter } = await load()

    // O banco é compartilhado: tudo daqui leva a marca, e só ela é conferida.
    const mark = crypto.randomUUID().slice(0, 8)
    const sportId = crypto.randomUUID()
    const [home, away] = [crypto.randomUUID(), crypto.randomUUID()]
    // Um minuto atrás: o relógio do banco pode estar um pouco atrás do nosso.
    const now = new Date(Date.now() - 60_000)
    const owners = ['aberto', 'outro', 'fora'].map((key) => ({
      key,
      userId: crypto.randomUUID(),
      barId: crypto.randomUUID()
    }))
    const byKey = (key: string) => owners.find((o) => o.key === key)?.barId

    await db.insert(user).values(
      owners.map((owner) => ({
        id: owner.userId,
        name: `Dono ${owner.key}`,
        email: `${owner.userId}@integration.invalid`,
        emailVerified: true,
        role: 'pub' as const,
        onboardingCompleted: true
      }))
    )

    try {
      await db.insert(sport).values({
        id: sportId,
        name: `Esporte ${mark}`,
        slug: `today-games-${sportId}`
      })
      await db.insert(team).values([
        { id: home, sportId, name: `Mandante ${mark}`, slug: `home-${home}` },
        { id: away, sportId, name: `Visitante ${mark}`, slug: `away-${away}` }
      ])
      await db.insert(bar).values(
        owners.map((owner, index) => ({
          id: owner.barId,
          userId: owner.userId,
          name: `Bar ${owner.key} ${mark}`,
          address: 'Rua descartável, 1',
          neighborhood: 'Teste',
          city: 'Teste',
          latitude: (-27.5 + index * 0.001).toFixed(8),
          longitude: (-47.25).toFixed(8),
          // O terceiro bar saiu do ar: o jogo dele não entra.
          isActive: owner.key !== 'fora'
        }))
      )

      const match = (barId: string | undefined, startsAt: Date) => ({
        id: crypto.randomUUID(),
        barId: barId as string,
        sportId,
        championship: `Campeonato ${mark}`,
        startsAt
      })
      // O mesmo jogo, na mesma hora, em dois bares no ar (times em ordens
      // diferentes).
      const shared = [
        match(byKey('aberto'), now),
        match(byKey('outro'), now),
        match(byKey('aberto'), now)
      ]
      // Amanhã (26 h à frente é sempre outro dia), e o do bar fora do ar.
      const tomorrow = match(
        byKey('aberto'),
        new Date(now.getTime() + 26 * HOUR)
      )
      const offAir = {
        ...match(byKey('fora'), now),
        participantFreeText: `Fora do ar ${mark}`
      }
      // Sem times: vale o texto livre.
      const freeText = {
        ...match(byKey('aberto'), now),
        participantFreeText: `Treino livre ${mark}`
      }
      await db.insert(event).values([...shared, tomorrow, offAir, freeText])
      await db.insert(eventParticipants).values(
        [...shared, tomorrow].flatMap((game) => {
          // O segundo bar cadastrou os times na ordem inversa: mesmo jogo.
          // O primeiro bar duas vezes na ordem certa conta um voto só, e o
          // empate fica com o primeiro título na ordem dos códigos.
          const flip = game === shared[1]
          return [
            { eventId: game.id, teamId: home, position: flip ? 1 : 0 },
            { eventId: game.id, teamId: away, position: flip ? 0 : 1 }
          ]
        })
      )

      // Sem sessão: a splash roda antes do login.
      const caller = appRouter.createCaller({
        auth: null,
        session: null,
        clientIp: '127.0.0.1'
      })
      const games = (await caller.pubs.todayGames()).filter((game) =>
        game.title.includes(mark)
      )

      // O jogo dos dois bares conta os dois; o bar fora do ar, nenhum.
      expect(
        games
          .map((game) => [game.title, game.bars])
          .sort(([a], [b]) => String(a).localeCompare(String(b)))
      ).toEqual([
        [`Mandante ${mark} × Visitante ${mark}`, 2],
        [`Treino livre ${mark}`, 1]
      ])
      for (const game of games) {
        expect(game.startsAt).toBe(now.toISOString())
        // Começou agora e não tem fim: ao vivo, pelo relógio do jogo.
        expect(game.live).toBe(true)
        expect(game.sportSlug).toBe(`today-games-${sportId}`)
      }
      // Quantos bares no ar passam cada jogo: o do bar fora do ar não conta.
      expect(
        Object.fromEntries(games.map((game) => [game.title, game.bars]))
      ).toEqual({
        [`Mandante ${mark} × Visitante ${mark}`]: 2,
        [`Treino livre ${mark}`]: 1
      })
      // A chave é a da régua do Explorar: o link da landing abre o jogo certo.
      const board = await caller.pubs.gameBoard({
        lat: -27.5,
        lng: -47.25,
        radiusKm: 1,
        day: brasiliaDay(now)
      })
      expect(games.map((game) => game.key).sort()).toEqual(
        board.games
          .filter((game) => game.title.includes(mark))
          .map((game) => game.key)
          .sort()
      )
    } finally {
      await db.delete(user).where(
        inArray(
          user.id,
          owners.map((owner) => owner.userId)
        )
      )
      await db.delete(team).where(inArray(team.id, [home, away]))
      await db.delete(sport).where(inArray(sport.id, [sportId]))
    }
  }
)
