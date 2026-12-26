import { afterEach, expect, test } from 'bun:test'
import { eq } from '@findsports_oficial/db'
import { areaAlert } from '@findsports_oficial/db/schema/area-alert'
import { user } from '@findsports_oficial/db/schema/auth'
import { event } from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { sendAreaAlerts } from '../lib/area-alerts'
import {
  contextFor,
  fakeEmailApi,
  inAMonth,
  load,
  seedBar
} from './integration-seed'

/**
 * "Avisar quando tiver" (WEB-578): um aviso por pessoa, um e-mail quando um
 * bar da área publica jogo, e o aviso se desliga. A API de e-mail é dublê, e
 * cada teste usa um ponto só dele, longe dos outros bares do banco.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const cleanups: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Bar no ponto, torcedor sem aviso, e a publicação esperada até o fim. */
async function seed(latitude: number, longitude: number) {
  const ctx = await seedBar('elite', 'active', null, {
    latitude: String(latitude),
    longitude: String(longitude)
  })
  cleanups.push(ctx.cleanup)
  const { appRouter } = await load()
  // O torcedor de `seedBar` com sessão de torcedor.
  const fan = appRouter.createCaller(contextFor(ctx.fanId, 'fan'))
  const alert = async () =>
    (
      await ctx.db
        .select()
        .from(areaAlert)
        .where(eq(areaAlert.userId, ctx.fanId))
    )[0]
  return { ...ctx, fan, alert }
}

integrationTest('liga, troca de lugar e desliga', async () => {
  const { fan, owner, alert } = await seed(-41.2, 12.4)
  expect(await fan.areaAlerts.mine()).toBeNull()

  const on = await fan.areaAlerts.turnOn({
    latitude: -41.20456,
    longitude: 12.39561,
    radiusKm: 5
  })
  // Só o ponto arredondado é guardado.
  expect(on).toEqual({ latitude: -41.2, longitude: 12.4, radiusKm: 5 })
  expect(await fan.areaAlerts.mine()).toEqual(on)

  await fan.areaAlerts.turnOn({ latitude: -30, longitude: 20, radiusKm: 10 })
  expect(await fan.areaAlerts.mine()).toEqual({
    latitude: -30,
    longitude: 20,
    radiusKm: 10
  })

  await fan.areaAlerts.turnOff()
  expect(await fan.areaAlerts.mine()).toBeNull()
  expect(await alert()).toBeUndefined()

  // Só torcedor liga aviso.
  await expect(owner.areaAlerts.mine()).rejects.toMatchObject({
    code: 'FORBIDDEN'
  })
})

integrationTest(
  'publicar na área manda um e-mail só e desliga o aviso',
  async () => {
    const sent = fakeEmailApi(cleanups)
    const { db, fan, fanId, owner, seedGame, alert } = await seed(-42.5, 30.1)
    // Publicado antes de ligar não conta.
    const before = await seedGame()
    await fan.areaAlerts.turnOn({
      latitude: -42.51,
      longitude: 30.1,
      radiusKm: 1
    })
    expect(await sendAreaAlerts()).toMatchObject({ sent: 0 })

    const [game] = await db.select().from(event).where(eq(event.id, before))
    const input = {
      sportId: game?.sportId as string,
      championship: 'Copa de teste',
      participantFreeText: 'Final do aviso',
      startsAt: inAMonth().toISOString()
    }
    // Rascunho não avisa ninguém.
    const { eventId: draft } = await owner.pub.createEvent({
      ...input,
      draft: true
    })
    await Bun.sleep(300)
    expect((await alert())?.sentAt).toBeNull()

    // Dois jogos no ar ao mesmo tempo: o rascunho e um novo.
    await Promise.all([
      owner.pub.updateEvent({ eventId: draft, publish: true }),
      owner.pub.createEvent(input)
    ])
    for (let i = 0; i < 40 && !sent.length; i++) await Bun.sleep(50)
    await Bun.sleep(300)

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      to: [`${fanId}@integration.invalid`],
      subject: 'Tem bar perto de você com jogo'
    })
    expect(sent[0]?.text).toContain('Final do aviso')
    expect(sent[0]?.text).toContain('/bar/bar-de-integracao-teste-')
    expect(sent[0]?.text).toContain('Este aviso já foi desligado.')
    expect(await fan.areaAlerts.mine()).toBeNull()
    expect((await alert())?.sentAt).toBeInstanceOf(Date)
    expect(await sendAreaAlerts()).toMatchObject({ sent: 0 })
  }
)

integrationTest(
  'longe, já acabado ou sem e-mail confirmado: nada',
  async () => {
    const sent = fakeEmailApi(cleanups)
    const { db, fan, fanId, seedGame } = await seed(-43.5, 40.1)
    // ~22 km ao norte do bar, com raio de 10.
    await fan.areaAlerts.turnOn({
      latitude: -43.3,
      longitude: 40.1,
      radiusKm: 10
    })
    const eventId = await seedGame()
    expect(await sendAreaAlerts({ eventId })).toMatchObject({ sent: 0 })

    await fan.areaAlerts.turnOn({
      latitude: -43.5,
      longitude: 40.1,
      radiusKm: 10
    })
    const again = await seedGame()
    const depois = new Date(inAMonth().getTime() + 2 * 86_400_000)
    expect(await sendAreaAlerts({ eventId: again, now: depois })).toMatchObject(
      { sent: 0 }
    )

    await db
      .update(user)
      .set({ emailVerified: false })
      .where(eq(user.id, fanId))
    expect(await sendAreaAlerts({ eventId: again })).toMatchObject({ sent: 0 })
    expect(sent).toHaveLength(0)
  }
)

integrationTest('provedor fora: o aviso segue ligado', async () => {
  fakeEmailApi(cleanups, 500)
  const { fan, seedGame } = await seed(-44.5, 50.1)
  await fan.areaAlerts.turnOn({ latitude: -44.5, longitude: 50.1, radiusKm: 3 })
  const eventId = await seedGame()
  expect(await sendAreaAlerts({ eventId })).toMatchObject({
    sent: 0,
    failed: 1
  })
  expect(await fan.areaAlerts.mine()).not.toBeNull()
})

integrationTest('cota do dia acabou: espera sem erro', async () => {
  // O provedor respondeu 429: o mesmo `EmailBudgetExceeded` do teto do app.
  fakeEmailApi(cleanups, 429)
  const { fan, seedGame } = await seed(-45.5, 60.1)
  await fan.areaAlerts.turnOn({ latitude: -45.5, longitude: 60.1, radiusKm: 3 })
  const eventId = await seedGame()
  expect(await sendAreaAlerts({ eventId })).toEqual({
    sent: 0,
    failed: 0,
    waiting: 1
  })
  expect(await fan.areaAlerts.mine()).not.toBeNull()
})
