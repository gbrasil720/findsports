import { afterEach, expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, type Role } from './integration-seed'

// Onde o onboarding parou (Houdini, Pessoas): `onboarding.saveProgress` grava
// o passo e os pulados, e só isso.

const integrationTest = isDisposableTestDatabase() ? test : test.skip

const created: string[] = []
afterEach(async () => {
  if (!created.length) return
  const { db } = await load()
  await db.delete(user).where(inArray(user.id, created.splice(0)))
})

async function seed(role: Role, { app = false, completed = false } = {}) {
  const { db, appRouter } = await load()
  const id = crypto.randomUUID()
  created.push(id)
  await db.insert(user).values({
    id,
    name: 'Quem cadastra',
    email: `${id}@integration.invalid`,
    emailVerified: true,
    role,
    onboardingCompleted: completed
  })
  const ctx = contextFor(id, role, new Date(), {
    onboardingCompleted: completed
  })
  const caller = appRouter.createCaller(
    app ? { ...ctx, headers: new Headers({ 'x-onside-client': 'app' }) } : ctx
  )
  const stored = async () =>
    (
      await db
        .select({ p: user.onboardingProgress })
        .from(user)
        .where(eq(user.id, id))
    )[0]?.p
  return { caller, stored }
}

integrationTest(
  'grava o passo e os pulados de antes dele, pelo web',
  async () => {
    const { caller, stored } = await seed('fan')
    expect(
      await caller.onboarding.saveProgress({
        flow: 'fan',
        step: 'onde',
        // `raio` vem depois de `onde`: ainda não foi pulado.
        skipped: ['times', 'raio']
      })
    ).toEqual({ saved: true })
    const progress = await stored()
    expect(progress).toMatchObject({
      flow: 'fan',
      via: 'web',
      step: 'onde',
      skipped: ['times']
    })
    expect(Date.parse(progress?.at ?? '')).toBeGreaterThan(Date.now() - 60_000)

    // O mesmo pedido de novo deixa o mesmo estado.
    await caller.onboarding.saveProgress({
      flow: 'fan',
      step: 'onde',
      skipped: ['times']
    })
    expect(await stored()).toMatchObject({ step: 'onde', skipped: ['times'] })
  }
)

integrationTest('o app grava como app, sem a rotina do bar', async () => {
  const { caller, stored } = await seed('pub', { app: true })
  await caller.onboarding.saveProgress({
    flow: 'pub',
    step: 'revisao',
    skipped: ['horario']
  })
  expect(await stored()).toMatchObject({
    flow: 'pub',
    via: 'app',
    step: 'revisao',
    skipped: ['horario']
  })
  await expect(
    caller.onboarding.saveProgress({ flow: 'pub', step: 'rotina' })
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

integrationTest(
  'passo de outro onboarding é recusado; outro papel e conta concluída não gravam',
  async () => {
    const fan = await seed('fan')
    await expect(
      fan.caller.onboarding.saveProgress({ flow: 'fan', step: 'horario' })
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(
      await fan.caller.onboarding.saveProgress({
        flow: 'pub',
        step: 'horario'
      })
    ).toEqual({ saved: false })
    expect(await fan.stored()).toBeNull()

    const done = await seed('fan', { completed: true })
    expect(
      await done.caller.onboarding.saveProgress({ flow: 'fan', step: 'times' })
    ).toEqual({ saved: false })
    expect(await done.stored()).toBeNull()
  }
)

integrationTest(
  'pedido atrasado não passa por cima de um mais novo, e voltar grava',
  async () => {
    const { caller, stored } = await seed('fan')
    await caller.onboarding.saveProgress({
      flow: 'fan',
      step: 'raio',
      sentAt: 2000
    })
    expect(
      await caller.onboarding.saveProgress({
        flow: 'fan',
        step: 'times',
        sentAt: 1000
      })
    ).toEqual({ saved: false })
    expect(await stored()).toMatchObject({ step: 'raio', sentAt: 2000 })

    // Voltar uma tela é o pedido mais novo: grava o passo de antes.
    await caller.onboarding.saveProgress({
      flow: 'fan',
      step: 'onde',
      sentAt: 3000
    })
    expect(await stored()).toMatchObject({ step: 'onde', sentAt: 3000 })
  }
)
