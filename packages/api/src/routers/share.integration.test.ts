import { afterEach, expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { attendance } from '@findsports_oficial/db/schema/attendance'
import { user } from '@findsports_oficial/db/schema/auth'
import { bar } from '@findsports_oficial/db/schema/platform'
import { shareLink } from '@findsports_oficial/db/schema/share'
import { DEFAULT_SHARE_CARD } from '@findsports_oficial/db/share-card'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import {
  readSharePreview,
  readWeekPreview,
  shareLinkRedirect
} from '../lib/share-card/http'
import { readWeekPoster } from '../lib/share-card/week-data'
import { inAMonth, type Plan, refusal, seedBar } from './integration-seed'

/**
 * Divulgar: quem vê quantos vão no cartaz, o que entra no cartaz da semana e o
 * link curto (conta gente, não robô, e só leva à página do bar).
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const HOUR = 3_600_000
const cleanups: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function barWithCrowd(plan: Plan) {
  const seed = await seedBar(plan, 'active', inAMonth())
  cleanups.push(seed.cleanup)
  const eventId = await seed.seedGame()
  /** Mais `n` pessoas marcam "Vou assistir aqui". */
  const mark = async (n: number) => {
    const ids = Array.from({ length: n }, () => crypto.randomUUID())
    cleanups.push(() => seed.db.delete(user).where(inArray(user.id, ids)))
    await seed.db.insert(user).values(
      ids.map((id) => ({
        id,
        name: 'Torcedor',
        email: `${id}@integration.invalid`,
        emailVerified: true,
        role: 'fan' as const
      }))
    )
    await seed.db
      .insert(attendance)
      .values(ids.map((userId) => ({ userId, eventId })))
  }
  const going = async () => ({
    owner: (await seed.owner.share.sheet({ eventId })).card.going,
    fan: (await seed.fan.share.sheet({ eventId })).card.going
  })
  return { ...seed, eventId, mark, going }
}

integrationTest(
  'quantos vão: o dono a partir de 5, os outros de 15',
  async () => {
    const seed = await barWithCrowd('elite')
    await seed.mark(4)
    expect(await seed.going()).toEqual({ owner: null, fan: null })
    await seed.mark(1)
    expect(await seed.going()).toEqual({ owner: 5, fan: null })
    await seed.mark(10)
    expect(await seed.going()).toEqual({ owner: 15, fan: 15 })

    // A prévia do link só conta quantos vão se o cartaz escolhido conta.
    const link = { ...DEFAULT_SHARE_CARD, eventId: seed.eventId }
    const describe = async (showGoing: boolean) => {
      const { code } = await seed.owner.share.createLink({ ...link, showGoing })
      return (await readSharePreview(seed.barId, seed.eventId, code))
        ?.description
    }
    expect(await describe(true)).toContain('15 pessoas vão.')
    expect(await describe(false)).not.toContain('pessoas vão')
  }
)

integrationTest('quantos vão é do Elite', async () => {
  for (const plan of ['starter', 'pro'] as const) {
    const seed = await barWithCrowd(plan)
    await seed.mark(15)
    expect(await seed.going()).toEqual({ owner: null, fan: null })
  }
})

integrationTest('cartaz da semana: só o que ainda não acabou', async () => {
  const seed = await seedBar('starter', 'active', inAMonth())
  cleanups.push(seed.cleanup)
  const now = Date.now()
  expect(await readWeekPreview(seed.barId)).toMatchObject({
    title: 'Veja o que vai passar no Bar de integração'
  })
  // Começou há 4 h e o bar disse que vai mais uma: segue no ar.
  await seed.seedGame({
    participantFreeText: 'Corrida longa',
    startsAt: new Date(now - 4 * HOUR),
    endsAt: new Date(now + HOUR)
  })
  await seed.seedGame({
    participantFreeText: 'Já acabou',
    startsAt: new Date(now - HOUR),
    endsAt: new Date(now - HOUR / 2)
  })
  await seed.seedGame({
    participantFreeText: 'Rascunho',
    startsAt: new Date(now + HOUR),
    publishedAt: null
  })
  const titles = async () =>
    (await readWeekPoster(seed.barId))?.games.map((game) => game.title)
  expect(await titles()).toEqual(['Corrida longa'])
  await seed.db
    .update(bar)
    .set({ isActive: false })
    .where(eq(bar.id, seed.barId))
  expect(await titles()).toBeUndefined()
})

integrationTest(
  'link curto: conta gente e só leva à página do bar',
  async () => {
    const seed = await seedBar('starter', 'active', inAMonth())
    cleanups.push(seed.cleanup)
    const eventId = await seed.seedGame()
    const { code } = await seed.owner.share.createLink({
      ...DEFAULT_SHARE_CARD,
      eventId
    })
    const open = async (agent: string, id = code) =>
      (
        await shareLinkRedirect(
          id,
          new Request(`https://www.onside.sh/j/${id}`, {
            headers: { 'user-agent': agent }
          })
        )
      ).headers.get('location')
    const opens = async () =>
      (
        await seed.db
          .select({ opens: shareLink.opens })
          .from(shareLink)
          .where(eq(shareLink.id, code))
      )[0]?.opens

    expect(await open('WhatsApp/2.24.20.79 A')).toStartWith('/bar/')
    expect(await opens()).toBe(0)
    const target = new URL((await open('Safari/604.1')) ?? '', 'https://x.test')
    expect(target.host).toBe('x.test')
    expect(target.searchParams.get('jogo')).toBe(eventId)
    expect(target.searchParams.get('ref')).toBe(code)
    expect(await opens()).toBe(1)
    for (const unknown of ['ZZZZZZZ', '//evil', "' or 1=1"])
      expect(await open('Safari/604.1', unknown)).toBe('/')

    // O torcedor divulga como torcedor, mesmo pedindo o cartaz deste bar.
    const fan = await seed.fan.share.createLink({
      ...DEFAULT_SHARE_CARD,
      eventId
    })
    expect(fan.options.role).toBe('fan')
    // Jogo fora do ar não tem cartaz nem link.
    await seed.owner.pub.updateEvent({ eventId, publish: false })
    expect(
      (
        await refusal(
          seed.owner.share.createLink({ ...DEFAULT_SHARE_CARD, eventId })
        )
      ).code
    ).toBe('NOT_FOUND')
  }
)
