import { expect, test } from 'bun:test'
import { eq } from '@findsports_oficial/db'
import {
  event,
  eventParticipants,
  sport,
  team
} from '@findsports_oficial/db/schema/platform'
import { weeklyGame } from '@findsports_oficial/db/schema/weekly-games'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { matchTeams } from '../lib/weekly-games/match-teams'
import { contextFor, inAMonth, load, seedBar } from './integration-seed'

/**
 * WEB-582 no banco: a pergunta antes de publicar (`pub.gameConflicts`) e o
 * aviso do Houdini saem da mesma regra, com o time em texto livre achado pelo
 * nome.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const HOUR = 3_600_000
/** Depois de amanhã às 13:00 de Brasília. */
const start = () => {
  const day = new Date(Date.now() + 2 * 24 * HOUR).toISOString().slice(0, 10)
  return new Date(`${day}T16:00:00Z`)
}

async function seed() {
  const a = await seedBar('elite', 'active', inAMonth())
  const b = await seedBar('elite', 'active', inAMonth())
  const { appRouter } = await load()
  const sportId = crypto.randomUUID()
  await a.db.insert(sport).values({
    id: sportId,
    name: `Esporte ${sportId}`,
    slug: `integration-${sportId}`
  })
  const teams = await a.db
    .insert(team)
    .values(
      ['Paris', 'Mamelodi Sundowns', 'Aston Villa'].map((name, i) => ({
        sportId,
        name,
        slug: `t${i}-${sportId}`
      }))
    )
    .returning({ id: team.id })
  const [paris, sundowns, villa] = teams.map((t) => t.id) as [
    string,
    string,
    string
  ]
  const publish = async (
    barId: string,
    startsAt: Date,
    teamIds: string[],
    freeText?: string
  ) => {
    const [row] = await a.db
      .insert(event)
      .values({
        barId,
        sportId,
        championship: `Final ${sportId}`,
        startsAt,
        participantFreeText: freeText
      })
      .returning({ id: event.id })
    const eventId = row?.id as string
    if (teamIds.length)
      await a.db
        .insert(eventParticipants)
        .values(
          teamIds.map((teamId, position) => ({ eventId, teamId, position }))
        )
    return eventId
  }
  return {
    a,
    b,
    db: a.db,
    sportId,
    paris,
    sundowns,
    villa,
    publish,
    list: (startsAt: Date) =>
      a.db.insert(weeklyGame).values({
        weekStart: startsAt.toISOString().slice(0, 10),
        key: sportId,
        sportId,
        championship: 'Mundial',
        title: 'Paris × Mamelodi Sundowns',
        homeTeamId: paris,
        awayTeamId: sundowns,
        startsAt
      }),
    houdini: async (onlyWarnings = false) => {
      const admin = appRouter.createCaller(
        contextFor(crypto.randomUUID(), 'admin')
      )
      return admin.adminEvents.list({
        period: 'all',
        search: `Final ${sportId}`,
        onlyWarnings
      })
    },
    cleanup: async () => {
      await a.cleanup()
      await b.cleanup()
      await a.db.delete(sport).where(eq(sport.id, sportId))
    }
  }
}

integrationTest('Novo jogo: a lista e outro bar respondem', async () => {
  const s = await seed()
  try {
    const at = start()
    const late = new Date(at.getTime() + 2 * HOUR)
    const ask = (
      startsAt: Date,
      game: { participantIds?: string[]; participantFreeText?: string }
    ) =>
      s.a.owner.pub.gameConflicts({
        sportId: s.sportId,
        championship: 'Final',
        startsAt: startsAt.toISOString(),
        ...game
      })
    const freeText = { participantFreeText: 'Paris X Sundowns FC' }

    expect(await ask(late, freeText)).toEqual([])
    // O próprio bar não se avisa; o rascunho de outro também não conta.
    await s.publish(s.a.barId, at, [s.paris, s.sundowns])
    expect(await ask(late, freeText)).toEqual([])

    const other = await s.publish(s.b.barId, at, [s.paris, s.sundowns])
    const draft = (publishedAt: Date | null) =>
      s.db.update(event).set({ publishedAt }).where(eq(event.id, other))
    await draft(null)
    expect(await ask(late, freeText)).toEqual([])
    await draft(at)
    expect(await ask(late, freeText)).toMatchObject([
      { source: 'bar', conflict: 'time', startsAt: at.toISOString() }
    ])
    await s.list(at)
    expect(await ask(late, freeText)).toEqual([
      {
        source: 'list',
        conflict: 'time',
        title: 'Paris × Mamelodi Sundowns',
        championship: 'Mundial',
        startsAt: at.toISOString()
      }
    ])
    expect(await ask(at, freeText)).toEqual([])
    expect(await ask(at, { participantIds: [s.paris, s.villa] })).toMatchObject(
      [{ source: 'list', conflict: 'opponent' }]
    )
  } finally {
    await s.cleanup()
  }
})

integrationTest('apelido de dois times é o do país do adversário', async () => {
  const s = await seed()
  try {
    const create = async (
      name: string,
      country: string,
      relevance: number,
      aliases = ''
    ) => {
      const id = crypto.randomUUID()
      await s.db.insert(team).values({
        id,
        sportId: s.sportId,
        name,
        slug: `t-${id}`,
        country,
        relevance,
        searchText: `${name.toLowerCase()}${aliases}`
      })
      return id
    }
    await create('Athletic Bilbao', 'ES', 88, ' | athletic')
    await create('Real Madrid', 'ES', 152)
    const mineiro = await create('Athletic-MG', 'BR', 9, ' | athletic')
    const tigre = await create('Novorizontino', 'BR', 16)

    const games = [
      ['Athletic', 'Novorizontino'],
      ['Real Madrid', 'Athletic FC'],
      ['Athletic-MG', 'Real Madrid'],
      // Adversário fora do catálogo: não dá para saber qual dos dois.
      ['Athletic', 'Pouso Alegre']
    ]
    const found = await matchTeams(s.sportId, games)
    expect(found.map((sides) => sides.map((t) => t?.name))).toEqual([
      ['Athletic-MG', 'Novorizontino'],
      ['Real Madrid', 'Athletic Bilbao'],
      ['Athletic-MG', 'Real Madrid'],
      [undefined, undefined]
    ])

    // Um bar escolheu no catálogo, o outro escreveu: é o mesmo jogo.
    const at = start()
    await s.publish(s.b.barId, at, [mineiro, tigre])
    const ask = (startsAt: Date) =>
      s.a.owner.pub.gameConflicts({
        sportId: s.sportId,
        championship: 'Série B',
        startsAt: startsAt.toISOString(),
        participantFreeText: 'Athletic x Novorizontino'
      })
    expect(await ask(at)).toEqual([])
    expect(await ask(new Date(at.getTime() + HOUR))).toMatchObject([
      { source: 'bar', conflict: 'time' }
    ])
  } finally {
    await s.cleanup()
  }
})

integrationTest('Houdini: marca só o jogo que não bate', async () => {
  const s = await seed()
  try {
    const at = start()
    const right = await s.publish(s.b.barId, at, [s.paris, s.sundowns])
    const wrong = await s.publish(
      s.a.barId,
      new Date(at.getTime() + 2 * HOUR),
      [s.paris, s.sundowns]
    )
    // Sem a lista não dá para saber qual vale: os dois.
    expect((await s.houdini(true)).games.map((g) => g.id)).toEqual([
      right,
      wrong
    ])
    await s.list(at)
    const { games, counts, warned } = await s.houdini()
    expect({ warned, counts: counts.warned }).toEqual({ warned: 1, counts: 1 })
    expect(games.find((g) => g.id === right)?.warnings).toEqual([])
    expect(games.find((g) => g.id === wrong)?.warnings).toMatchObject([
      { kind: 'divergent', games: [{ source: 'list', conflict: 'time' }] }
    ])
  } finally {
    await s.cleanup()
  }
})
