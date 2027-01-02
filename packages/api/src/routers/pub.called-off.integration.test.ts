import { afterEach, expect, test } from 'bun:test'
import { eq } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { event } from '@findsports_oficial/db/schema/platform'
import { shareLink } from '@findsports_oficial/db/schema/share'
import { friendship } from '@findsports_oficial/db/schema/social'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { notifyCalledOff } from '../lib/event-called-off'
import {
  contextFor,
  fakeEmailApi,
  inAMonth,
  load,
  refusal,
  seedBar
} from './integration-seed'

/**
 * Tirar do ar um jogo que ia passar: some do torcedor, volta com o mesmo
 * botão, e cada pessoa que tinha marcado recebe um e-mail só. Mais o canal do
 * jogo e quantas vezes abriram o link do bar, que moram na mesma linha de Hoje.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const cleanups: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Mais um torcedor, apagado no fim do teste. */
async function anotherFan(name: string) {
  const { db, appRouter } = await load()
  const id = crypto.randomUUID()
  await db.insert(user).values({
    id,
    name,
    email: `${id}@integration.invalid`,
    emailVerified: true,
    role: 'fan',
    onboardingCompleted: true
  })
  cleanups.push(() => db.delete(user).where(eq(user.id, id)))
  return { id, caller: appRouter.createCaller(contextFor(id, 'fan')) }
}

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
  const code = (await mine())?.code
  expect(code).toBeString()

  await seed.owner.pub.updateEvent({ eventId, publish: false })
  for (let i = 0; i < 40 && !sent.length; i++) await Bun.sleep(50)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    to: [`${seed.fanId}@integration.invalid`],
    subject: 'Bar de integração não vai mais passar Final da casa'
  })
  expect(await seen()).not.toContain(eventId)
  // Fora do ar, o código do balcão não sai para tela nenhuma.
  expect(await mine()).toMatchObject({ calledOff: true, code: null })

  // De volta ao ar a presença vale, com o mesmo código. Tirar outra vez só
  // avisa quem marcou depois da volta: quem já foi avisado não recebe outro
  // e-mail.
  await seed.owner.pub.updateEvent({ eventId, publish: true })
  expect(await mine()).toMatchObject({ calledOff: false, missed: false, code })
  const late = await anotherFan('Chegou Depois')
  await late.caller.attendance.set({ eventId, attending: true })
  await seed.owner.pub.updateEvent({ eventId, publish: false })
  for (let i = 0; i < 40 && sent.length < 2; i++) await Bun.sleep(50)
  expect(await notifyCalledOff(eventId)).toBe(0)
  await Bun.sleep(200)
  expect(sent.map((email) => email.to[0])).toEqual([
    `${seed.fanId}@integration.invalid`,
    `${late.id}@integration.invalid`
  ])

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

integrationTest('excluir jogo no ar avisa quem marcou', async () => {
  const sent = fakeEmailApi(cleanups)
  const seed = await seedBar('starter', 'active', inAMonth())
  cleanups.push(seed.cleanup)
  const mark = async (participantFreeText: string) => {
    const eventId = await seed.seedGame({ participantFreeText })
    await seed.fan.attendance.set({ eventId, attending: true })
    return eventId
  }
  // Rascunho já avisou ao sair do ar, e jogo que começou não avisa mais.
  const draft = await mark('Rascunho')
  const started = await mark('Já começou')
  await seed.db
    .update(event)
    .set({ publishedAt: null })
    .where(eq(event.id, draft))
  await seed.db
    .update(event)
    .set({ startsAt: new Date(Date.now() - 60_000) })
    .where(eq(event.id, started))
  const upcoming = await mark('Final da casa')
  for (const eventId of [draft, started, upcoming]) {
    await seed.owner.pub.deleteEvent({ eventId })
  }

  for (let i = 0; i < 40 && !sent.length; i++) await Bun.sleep(50)
  await Bun.sleep(200)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    to: [`${seed.fanId}@integration.invalid`],
    subject: 'Bar de integração não vai mais passar Final da casa'
  })
})

integrationTest(
  'jogo tirado do ar some das listas de quem marcou',
  async () => {
    fakeEmailApi(cleanups)
    const seed = await seedBar('elite', 'active', inAMonth(), {
      confirmsCodesLater: true
    })
    cleanups.push(seed.cleanup)
    const friend = await anotherFan('Marina')
    await seed.db.insert(friendship).values({
      requesterId: seed.fanId,
      addresseeId: friend.id,
      via: 'search',
      acceptedAt: new Date()
    })
    const { createFriendCall } = await import('../lib/friend-calls')
    const eventId = await seed.seedGame()
    await seed.fan.attendance.set({ eventId, attending: true })
    await createFriendCall({
      fromUserId: seed.fanId,
      toUserId: friend.id,
      eventId,
      barId: seed.barId
    })
    const lists = async () => ({
      going: (await seed.owner.barReservations.going()).length,
      calls: (await friend.caller.friends.notices()).calls.length,
      friendsNext: (await friend.caller.friends.profile({ userId: seed.fanId }))
        .nextGame?.eventId
    })
    expect(await lists()).toEqual({ going: 1, calls: 1, friendsNext: eventId })

    await seed.owner.pub.updateEvent({ eventId, publish: false })
    expect(await lists()).toEqual({
      going: 0,
      calls: 0,
      friendsNext: undefined
    })

    // Passou a hora: o que não aconteceu não pergunta "Voltaria?" ao torcedor
    // nem "Faltou lançar?" ao dono.
    const afterGame = async () => ({
      questions: (await seed.fan.postGame.pending()).length,
      notLogged: (await seed.owner.reservationValidation.notLogged()).length
    })
    const startsAt = new Date(Date.now() - 5 * 3_600_000)
    const move = (publishedAt: Date | null) =>
      seed.db
        .update(event)
        .set({ startsAt, publishedAt })
        .where(eq(event.id, eventId))
    await move(new Date())
    expect(await afterGame()).toEqual({ questions: 1, notLogged: 1 })
    await move(null)
    expect(await afterGame()).toEqual({ questions: 0, notLogged: 0 })
  }
)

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
