import { afterEach, expect, spyOn, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { attendance } from '@findsports_oficial/db/schema/attendance'
import { user } from '@findsports_oficial/db/schema/auth'
import { bar, userFavoriteBars } from '@findsports_oficial/db/schema/platform'
import { barRating } from '@findsports_oficial/db/schema/rating'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import {
  contextFor,
  fakeEmailApi,
  inAMonth,
  load,
  seedBar
} from './integration-seed'

// Redesign de Pessoas no Houdini: filtros com número, "onboarding parado",
// "No app" e onboarding na ficha, e a troca de e-mail.

const integrationTest = isDisposableTestDatabase() ? test : test.skip

const created: string[] = []
const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  if (!created.length) return
  const { db } = await load()
  await db.delete(user).where(inArray(user.id, created.splice(0)))
})

const DAY = 24 * 3_600_000

async function seedPerson(fields: Partial<typeof user.$inferInsert> = {}) {
  const { db } = await load()
  const id = crypto.randomUUID()
  created.push(id)
  await db.insert(user).values({
    id,
    name: 'Pessoa de Pessoas',
    email: `${id}@integration.invalid`,
    emailVerified: true,
    role: 'fan',
    onboardingCompleted: true,
    ...fields
  })
  return { id, email: `${id}@integration.invalid` }
}

async function setup() {
  const { appRouter } = await load()
  const { auth } = await import('@findsports_oficial/auth')
  const adminId = crypto.randomUUID()
  return {
    admin: appRouter.createCaller(contextFor(adminId, 'admin')),
    adminId,
    fan: appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan')),
    auth
  }
}

integrationTest(
  'filtro Sumidas, números da base e onboarding parado na linha',
  async () => {
    const { admin } = await setup()
    const old = new Date(Date.now() - 3 * DAY)
    const gone = await seedPerson({ banned: true, banReason: 'teste' })
    const stalled = await seedPerson({
      onboardingCompleted: false,
      createdAt: old
    })
    // Mexeu há pouco: ainda não parou.
    const moving = await seedPerson({
      onboardingCompleted: false,
      createdAt: old,
      onboardingProgress: {
        flow: 'fan',
        via: 'web',
        step: 'times',
        skipped: [],
        at: new Date().toISOString()
      }
    })

    const banned = await admin.adminUsers.list({
      filter: 'banned',
      search: gone.id
    })
    expect(banned.users.map((u) => u.id)).toEqual([gone.id])
    expect(
      (await admin.adminUsers.list({ filter: 'banned', search: stalled.id }))
        .users
    ).toEqual([])
    expect(banned.total).toBe(banned.fans + banned.pubs + banned.admins)
    expect(banned.banned).toBeGreaterThanOrEqual(1)

    const row = async (id: string) =>
      (await admin.adminUsers.list({ search: id })).users[0]
    expect((await row(stalled.id))?.onboardingStalled).toBe(true)
    expect((await row(moving.id))?.onboardingStalled).toBe(false)
    expect((await row(gone.id))?.onboardingStalled).toBe(false)
  }
)

integrationTest(
  'ficha do torcedor: No app e os passos do onboarding parado',
  async () => {
    const { admin } = await setup()
    const seeded = await seedBar('pro', 'active', inAMonth())
    cleanups.push(seeded.cleanup)
    const { db, fanId } = seeded
    const game = await seeded.seedGame({
      startsAt: new Date(Date.now() - 2 * DAY)
    })
    await db.insert(attendance).values({ userId: fanId, eventId: game })
    await db
      .insert(userFavoriteBars)
      .values({ userId: fanId, barId: seeded.barId })
    await db.insert(barRating).values({
      barId: seeded.barId,
      actorUserId: fanId,
      eventId: game,
      wouldReturn: true
    })
    const at = new Date(Date.now() - 2 * DAY).toISOString()
    await db
      .update(user)
      .set({
        onboardingCompleted: false,
        onboardingProgress: {
          flow: 'fan',
          via: 'app',
          step: 'onde',
          skipped: ['times'],
          at
        }
      })
      .where(eq(user.id, fanId))

    const ficha = await admin.adminUsers.ficha({ userId: fanId })
    expect(ficha.app).toEqual({ marked: 1, visits: 0, saved: 1, ratings: 1 })
    expect(ficha.onboarding).toMatchObject({
      completed: false,
      stalled: true,
      via: 'app',
      progress: { flow: 'fan', at }
    })
    expect(
      ficha.onboarding.progress?.steps.map((s) => [s.key, s.state])
    ).toEqual([
      ['esportes', 'done'],
      ['times', 'skipped'],
      ['onde', 'current'],
      ['raio', 'todo'],
      ['confere', 'todo']
    ])
    expect('onboardingProgress' in ficha.account).toBe(false)
  }
)

integrationTest(
  'troca o e-mail: confirmação no novo, aviso ao antigo e Grimório',
  async () => {
    const { admin, adminId, auth } = await setup()
    const person = await seedPerson()
    const sent = fakeEmailApi(cleanups)
    const verify = spyOn(
      auth.options.emailVerification,
      'sendVerificationEmail'
    ).mockResolvedValue()
    cleanups.push(() => verify.mockRestore())
    const next = `Novo-${person.id}@Integration.invalid`

    expect(
      await admin.adminUsers.changeEmail({ userId: person.id, email: next })
    ).toEqual({
      email: next.toLowerCase(),
      previous: person.email,
      requireConfirmation: true,
      stripe: false,
      notified: true
    })
    const { db } = await load()
    const [row] = await db
      .select({ email: user.email, verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, person.id))
    expect(row).toEqual({ email: next.toLowerCase(), verified: false })
    expect(verify).toHaveBeenCalledTimes(1)
    expect(
      (verify.mock.calls[0] as unknown as [{ user: { email: string } }])[0].user
        .email
    ).toBe(next.toLowerCase())
    expect(sent.map((m) => m.to)).toEqual([[person.email]])
    expect(sent[0]?.text).toContain(next.toLowerCase())

    const { entries } = await admin.grimorio.list({
      targetType: 'user',
      targetId: person.id
    })
    expect(entries).toMatchObject([
      {
        kind: 'user.change_email',
        actorId: adminId,
        targetLabel: next.toLowerCase(),
        before: { email: person.email },
        detail: { requireConfirmation: true }
      }
    ])
  }
)

integrationTest(
  'sem pedir confirmação a conta fica confirmada e não sai link',
  async () => {
    const { admin, auth } = await setup()
    const person = await seedPerson({ emailVerified: false })
    fakeEmailApi(cleanups)
    const verify = spyOn(
      auth.options.emailVerification,
      'sendVerificationEmail'
    ).mockResolvedValue()
    cleanups.push(() => verify.mockRestore())
    await admin.adminUsers.changeEmail({
      userId: person.id,
      email: `outro-${person.id}@integration.invalid`,
      requireConfirmation: false
    })
    const { db } = await load()
    const [row] = await db
      .select({ verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, person.id))
    expect(row?.verified).toBe(true)
    expect(verify).not.toHaveBeenCalled()
  }
)

integrationTest(
  'e-mail de outra conta é recusado, sem troca nem registro',
  async () => {
    const { admin } = await setup()
    const person = await seedPerson()
    const other = await seedPerson({ name: 'Cervejaria Lapa' })
    const sent = fakeEmailApi(cleanups)
    await expect(
      admin.adminUsers.changeEmail({
        userId: person.id,
        email: other.email.toUpperCase()
      })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message:
        'Esse e-mail já é de outra conta (Cervejaria Lapa). Uma conta por e-mail.'
    })
    await expect(
      admin.adminUsers.changeEmail({ userId: person.id, email: person.email })
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(sent).toEqual([])
    const { entries } = await admin.grimorio.list({
      targetType: 'user',
      targetId: person.id
    })
    expect(entries).toEqual([])
  }
)

integrationTest(
  'conta de bar: o cliente do Stripe acompanha só sem e-mail próprio da nota',
  async () => {
    const { admin } = await setup()
    const seeded = await seedBar('pro', 'active', inAMonth())
    cleanups.push(seeded.cleanup)
    fakeEmailApi(cleanups)
    const { stripeClient } = await import(
      '@findsports_oficial/auth/stripe-client'
    )
    const update = spyOn(stripeClient.customers, 'update').mockImplementation(
      (() =>
        Promise.resolve({})) as unknown as typeof stripeClient.customers.update
    )
    cleanups.push(() => update.mockRestore())
    const { db } = seeded
    await db
      .update(user)
      .set({ stripeCustomerId: `cus_${seeded.ownerId}` })
      .where(eq(user.id, seeded.ownerId))

    const first = `dono-${seeded.ownerId}@integration.invalid`
    expect(
      (
        await admin.adminUsers.changeEmail({
          userId: seeded.ownerId,
          email: first
        })
      ).stripe
    ).toBe(true)
    expect(update.mock.calls[0]?.slice(0, 2)).toEqual([
      `cus_${seeded.ownerId}`,
      { email: first }
    ])

    await db
      .update(bar)
      .set({ invoiceEmail: 'financeiro@bar.invalid' })
      .where(eq(bar.id, seeded.barId))
    expect(
      (
        await admin.adminUsers.changeEmail({
          userId: seeded.ownerId,
          email: `segundo-${seeded.ownerId}@integration.invalid`
        })
      ).stripe
    ).toBe(false)
    expect(update).toHaveBeenCalledTimes(1)
  }
)

integrationTest('Stripe fora do ar: nada muda', async () => {
  const { admin } = await setup()
  const seeded = await seedBar('pro', 'active', inAMonth())
  cleanups.push(seeded.cleanup)
  const sent = fakeEmailApi(cleanups)
  const { stripeClient } = await import(
    '@findsports_oficial/auth/stripe-client'
  )
  const update = spyOn(stripeClient.customers, 'update').mockImplementation(
    (() =>
      Promise.reject(
        Object.assign(new Error('fora'), { type: 'StripeConnectionError' })
      )) as unknown as typeof stripeClient.customers.update
  )
  cleanups.push(() => update.mockRestore())
  const { db } = seeded
  await db
    .update(user)
    .set({ stripeCustomerId: `cus_${seeded.ownerId}` })
    .where(eq(user.id, seeded.ownerId))
  await expect(
    admin.adminUsers.changeEmail({
      userId: seeded.ownerId,
      email: `x-${seeded.ownerId}@integration.invalid`
    })
  ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
  const [row] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, seeded.ownerId))
  expect(row?.email).toBe(`${seeded.ownerId}@integration.invalid`)
  expect(sent).toEqual([])
})

integrationTest(
  'duas trocas ao mesmo tempo: cada uma registra e avisa o e-mail que substituiu',
  async () => {
    const { admin } = await setup()
    const person = await seedPerson()
    const sent = fakeEmailApi(cleanups)
    const b = `b-${person.id}@integration.invalid`
    const c = `c-${person.id}@integration.invalid`
    await Promise.all([
      admin.adminUsers.changeEmail({
        userId: person.id,
        email: b,
        requireConfirmation: false
      }),
      admin.adminUsers.changeEmail({
        userId: person.id,
        email: c,
        requireConfirmation: false
      })
    ])
    const { entries } = await admin.grimorio.list({
      targetType: 'user',
      targetId: person.id
    })
    // As duas podem cair no mesmo milissegundo: a ordem vem da cadeia, não
    // da hora do Grimório.
    const pairs = entries.map((e) => [
      (e.before as { email: string }).email,
      (e.after as { email: string }).email
    ])
    expect(pairs).toHaveLength(2)
    const first = pairs.find(([before]) => before === person.email)
    const second = pairs.find((pair) => pair !== first)
    expect(first).toBeDefined()
    expect(second?.[0]).toBe(first?.[1])
    const chain = [first, second]
    const { db } = await load()
    const [row] = await db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, person.id))
    expect(row?.email).toBe(chain[1]?.[1])
    expect(sent.map((m) => m.to[0]).sort()).toEqual(
      [person.email, chain[0]?.[1]].sort()
    )
  }
)

integrationTest(
  'outra conta pega o e-mail depois do Stripe aceitar: Stripe volta e recusa',
  async () => {
    const { admin } = await setup()
    const seeded = await seedBar('pro', 'active', inAMonth())
    cleanups.push(seeded.cleanup)
    const other = await seedPerson()
    fakeEmailApi(cleanups)
    const { db } = seeded
    const next = `disputado-${seeded.ownerId}@integration.invalid`
    const { stripeClient } = await import(
      '@findsports_oficial/auth/stripe-client'
    )
    let calls = 0
    const update = spyOn(stripeClient.customers, 'update').mockImplementation(
      (async () => {
        calls += 1
        if (calls === 1) {
          await db
            .update(user)
            .set({ email: next })
            .where(eq(user.id, other.id))
        }
        return {}
      }) as unknown as typeof stripeClient.customers.update
    )
    cleanups.push(() => update.mockRestore())
    await db
      .update(user)
      .set({ stripeCustomerId: `cus_${seeded.ownerId}` })
      .where(eq(user.id, seeded.ownerId))
    await expect(
      admin.adminUsers.changeEmail({ userId: seeded.ownerId, email: next })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(update.mock.calls.map((call) => call[1])).toEqual([
      { email: next },
      { email: `${seeded.ownerId}@integration.invalid` }
    ])
  }
)

integrationTest(
  'cliente apagado no Stripe e aviso recusado: a troca fica e a resposta diz',
  async () => {
    const { admin } = await setup()
    const seeded = await seedBar('pro', 'active', inAMonth())
    cleanups.push(seeded.cleanup)
    fakeEmailApi(cleanups, 500)
    const { stripeClient } = await import(
      '@findsports_oficial/auth/stripe-client'
    )
    const update = spyOn(stripeClient.customers, 'update').mockImplementation(
      (() =>
        Promise.reject(
          Object.assign(new Error('sumiu'), { code: 'resource_missing' })
        )) as unknown as typeof stripeClient.customers.update
    )
    cleanups.push(() => update.mockRestore())
    const { db } = seeded
    await db
      .update(user)
      .set({ stripeCustomerId: `cus_${seeded.ownerId}` })
      .where(eq(user.id, seeded.ownerId))
    expect(
      await admin.adminUsers.changeEmail({
        userId: seeded.ownerId,
        email: `apagado-${seeded.ownerId}@integration.invalid`,
        requireConfirmation: false
      })
    ).toMatchObject({ stripe: false, notified: false })
  }
)

integrationTest('trocar e-mail é só de admin', async () => {
  const { fan } = await setup()
  const person = await seedPerson()
  await expect(
    fan.adminUsers.changeEmail({
      userId: person.id,
      email: `y-${person.id}@integration.invalid`
    })
  ).rejects.toThrow('administradores')
})
