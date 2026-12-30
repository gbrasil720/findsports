import { afterEach, expect, test } from 'bun:test'
import { eq } from '@findsports_oficial/db'
import { shareLink } from '@findsports_oficial/db/schema/share'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { notifyCalledOff } from '../lib/event-called-off'
import { fakeEmailApi, inAMonth, refusal, seedBar } from './integration-seed'

/**
 * Tirar do ar um jogo que ia passar: some do torcedor, volta com o mesmo
 * botão, e quem tinha marcado recebe um e-mail só. Mais o canal do jogo e
 * quantos abriram o link do bar, que moram na mesma linha de Hoje.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const cleanups: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

integrationTest('tirar do ar avisa quem marcou, uma vez, e volta', async () => {
  const sent = fakeEmailApi(cleanups)
  const seed = await seedBar('elite', 'active', inAMonth())
  cleanups.push(seed.cleanup)
  const eventId = await seed.seedGame({ participantFreeText: 'Final da casa' })
  await seed.fan.attendance.set({ eventId, attending: true })
  const seen = async () =>
    (await seed.fan.pubs.getById({ id: seed.barId })).events.map((e) => e.id)
  const mine = async () =>
    (await seed.fan.attendance.mine()).find((game) => game.eventId === eventId)
  expect(await seen()).toContain(eventId)
  expect(await mine()).toMatchObject({ calledOff: false })

  await seed.owner.pub.updateEvent({ eventId, publish: false })
  for (let i = 0; i < 40 && !sent.length; i++) await Bun.sleep(50)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    to: [`${seed.fanId}@integration.invalid`],
    subject: 'Bar de integração não vai mais passar Final da casa'
  })
  expect(await seen()).not.toContain(eventId)
  expect(await mine()).toMatchObject({ calledOff: true })

  // De volta ao ar a presença vale; tirar outra vez não manda outro e-mail.
  await seed.owner.pub.updateEvent({ eventId, publish: true })
  expect(await mine()).toMatchObject({ calledOff: false, missed: false })
  await seed.owner.pub.updateEvent({ eventId, publish: false })
  expect(await notifyCalledOff(eventId)).toBe(0)
  await Bun.sleep(200)
  expect(sent).toHaveLength(1)

  const live = await seed.seedGame({
    startsAt: new Date(Date.now() - 60_000)
  })
  expect(
    (
      await refusal(
        seed.owner.pub.updateEvent({ eventId: live, publish: false })
      )
    ).code
  ).toBe('PRECONDITION_FAILED')
})

integrationTest('canal do jogo e aberturas do link do bar', async () => {
  const seed = await seedBar('starter', 'active', inAMonth())
  cleanups.push(seed.cleanup)
  const eventId = await seed.seedGame()
  const mine = async () =>
    (await seed.owner.pub.getMyEvents()).find((e) => e.id === eventId)

  await seed.owner.pub.updateEvent({ eventId, channel: '  Premiere ' })
  expect(await mine()).toMatchObject({ channel: 'Premiere', bolacha: null })
  // Mudar outra coisa não apaga o canal; vazio apaga.
  await seed.owner.pub.updateEvent({ eventId, withSound: true })
  expect((await mine())?.channel).toBe('Premiere')
  await seed.owner.pub.updateEvent({ eventId, channel: '' })
  expect((await mine())?.channel).toBeNull()

  expect(await seed.owner.share.eventOpens()).toEqual([])
  const link = {
    eventId,
    kind: 'jogo',
    palette: 'noite',
    font: 'anton',
    call: 0,
    photoId: null,
    showGoing: false
  } as const
  const { code } = await seed.owner.share.createLink(link)
  await seed.fan.share.createLink(link)
  expect(await seed.owner.share.eventOpens()).toEqual([{ eventId, opens: 0 }])
  await seed.db
    .update(shareLink)
    .set({ opens: 3 })
    .where(eq(shareLink.id, code))
  expect(await seed.owner.share.eventOpens()).toEqual([{ eventId, opens: 3 }])
})
