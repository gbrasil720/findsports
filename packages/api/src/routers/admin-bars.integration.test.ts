import { expect, test } from 'bun:test'
import { eq } from '@findsports_oficial/db'
import { stripeSubscription, user } from '@findsports_oficial/db/schema/auth'
import {
  bar,
  event,
  sport,
  subscription
} from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, refusal, seedBar } from './integration-seed'

/**
 * Bares do Houdini, `/houdini/bares` (WEB-354), contra o banco de verdade: a busca pelos três
 * caminhos do suporte e o plano efetivo saindo da mesma regra do app.
 */

const integrationTest = isDisposableTestDatabase() ? test : test.skip

const DAY = 24 * 3_600_000

async function admin() {
  const { appRouter } = await load()
  return appRouter.createCaller(contextFor(crypto.randomUUID(), 'admin'))
}

integrationTest('acha o bar por nome, e-mail do dono e id', async () => {
  const name = `Boteco ${crypto.randomUUID()}`
  const seeded = await seedBar('pro', 'active', new Date(Date.now() + DAY), {
    name
  })
  try {
    const caller = await admin()
    const [owner] = await seeded.db
      .select({ id: bar.userId, email: user.email })
      .from(bar)
      .innerJoin(user, eq(user.id, bar.userId))
      .where(eq(bar.id, seeded.barId))

    // Pedaço do nome em outra caixa, e-mail do dono, id do bar e id do dono.
    for (const search of [
      name.slice(0, 20).toUpperCase(),
      owner?.email,
      seeded.barId,
      owner?.id
    ]) {
      const result = await caller.adminBars.list({ search })
      expect(result.matched, search).toBe(1)
      expect(result.bars[0]).toMatchObject({
        id: seeded.barId,
        name,
        ownerEmail: owner?.email
      })
    }

    // `%` e `_` são texto, não curinga.
    expect((await caller.adminBars.list({ search: '%' })).matched).toBe(0)
    // A segunda página de uma busca de um bar só vem vazia, com o total certo.
    const page2 = await caller.adminBars.list({ search: name, page: 2 })
    expect(page2).toMatchObject({ bars: [], matched: 1 })
  } finally {
    await seeded.cleanup()
  }
})

integrationTest('recusa dono de bar e torcedor', async () => {
  const seeded = await seedBar('pro', 'active', new Date(Date.now() + DAY))
  try {
    for (const caller of [seeded.owner, seeded.fan]) {
      expect((await refusal(caller.adminBars.list({}))).code).toBe('FORBIDDEN')
    }
  } finally {
    await seeded.cleanup()
  }
})

integrationTest(
  'trial vencido: sem plano efetivo, situação trial_ended',
  async () => {
    const ended = new Date(Date.now() - DAY)
    const seeded = await seedBar('elite', 'trialing', ended)
    try {
      const result = await (await admin()).adminBars.list({
        search: seeded.barId
      })
      expect(result.bars[0]).toMatchObject({
        subscription: {
          plan: 'elite',
          status: 'trialing',
          currentPeriodEnd: ended,
          provider: null,
          externalSubscriptionId: null
        },
        currentPlan: null,
        standing: 'trial_ended',
        stripeUrl: null,
        cancelAt: null,
        upcomingGames: 0
      })
    } finally {
      await seeded.cleanup()
    }
  }
)

integrationTest(
  'assinatura ativa no Stripe: plano, link, cancelamento agendado e jogos futuros',
  async () => {
    const seeded = await seedBar('pro', 'active', new Date(Date.now() + DAY))
    const { db } = seeded
    const stripeId = `sub_${crypto.randomUUID()}`
    const cancelAt = new Date(Date.now() + 10 * DAY)
    cancelAt.setMilliseconds(0)
    const sportId = crypto.randomUUID()
    try {
      await db
        .update(subscription)
        .set({ provider: 'stripe', externalSubscriptionId: stripeId })
        .where(eq(subscription.barId, seeded.barId))
      const [owner] = await db
        .select({ id: bar.userId })
        .from(bar)
        .where(eq(bar.id, seeded.barId))
      await db.insert(stripeSubscription).values({
        id: crypto.randomUUID(),
        plan: 'pro',
        referenceId: owner?.id as string,
        stripeSubscriptionId: stripeId,
        status: 'active',
        cancelAt
      })
      await db.insert(sport).values({
        id: sportId,
        name: `Esporte ${sportId}`,
        slug: `integration-${sportId}`
      })
      // Dois por vir, um que já começou e um rascunho por vir (WEB-436): só
      // os dois primeiros contam.
      await db.insert(event).values(
        [DAY, 2 * DAY, -DAY, 3 * DAY].map((offset) => ({
          barId: seeded.barId,
          sportId,
          championship: 'Campeonato de integração',
          startsAt: new Date(Date.now() + offset),
          ...(offset === 3 * DAY && { publishedAt: null })
        }))
      )

      const result = await (await admin()).adminBars.list({
        search: seeded.barId
      })
      expect(result.bars).toHaveLength(1)
      expect(result.bars[0]).toMatchObject({
        isActive: true,
        barPlan: 'pro',
        currentPlan: 'pro',
        standing: 'current',
        stripeUrl: `https://dashboard.stripe.com/test/subscriptions/${stripeId}`,
        cancelAt,
        upcomingGames: 2
      })
      // A ficha mostra o rascunho, marcado, depois dos publicados.
      const ficha = await (await admin()).adminBars.ficha({
        barId: seeded.barId
      })
      expect(ficha.games.map((g) => g.draft)).toEqual([false, false, true])
    } finally {
      await seeded.cleanup()
      await db
        .delete(stripeSubscription)
        .where(eq(stripeSubscription.stripeSubscriptionId, stripeId))
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

integrationTest(
  'bar sem assinatura aparece, sem plano nem situação',
  async () => {
    const seeded = await seedBar('starter', 'trialing', null)
    try {
      await seeded.db
        .delete(subscription)
        .where(eq(subscription.barId, seeded.barId))
      const result = await (await admin()).adminBars.list({
        search: seeded.barId
      })
      expect(result.bars[0]).toMatchObject({
        subscription: null,
        currentPlan: null,
        standing: null,
        stripeUrl: null
      })
    } finally {
      await seeded.cleanup()
    }
  }
)

integrationTest(
  'filtros da lista com os números, jogos em 30 dias e a ficha ao lado',
  async () => {
    const name = `Filtro ${crypto.randomUUID()}`
    const trial = await seedBar(
      'elite',
      'trialing',
      new Date(Date.now() + DAY),
      {
        name: `${name} teste`
      }
    )
    const paying = await seedBar('pro', 'active', new Date(Date.now() + DAY), {
      name: `${name} pagando`
    })
    const sportId = crypto.randomUUID()
    try {
      await paying.db
        .update(bar)
        .set({ isActive: false })
        .where(eq(bar.id, paying.barId))
      await trial.db.insert(sport).values({
        id: sportId,
        name: `Esporte ${sportId}`,
        slug: `integration-${sportId}`
      })
      // Dois nos últimos 30 dias, um de 40 dias atrás e um por vir.
      await trial.db.insert(event).values(
        [-DAY, -2 * DAY, -40 * DAY, DAY].map((offset) => ({
          barId: trial.barId,
          sportId,
          championship: `Campeonato ${offset}`,
          startsAt: new Date(Date.now() + offset)
        }))
      )
      const caller = await admin()

      const all = await caller.adminBars.list({ search: name })
      expect(all.counts).toEqual({
        all: 2,
        live: 1,
        trial: 1,
        paying: 1,
        off: 1
      })
      expect(all.bars.find((b) => b.id === trial.barId)?.games30d).toBe(2)

      for (const [status, id] of [
        ['live', trial.barId],
        ['trial', trial.barId],
        ['paying', paying.barId],
        ['off', paying.barId]
      ] as const) {
        const result = await caller.adminBars.list({ search: name, status })
        expect(
          result.bars.map((b) => b.id),
          status
        ).toEqual([id])
        expect(result.matched).toBe(1)
        // Os números não mudam com o filtro.
        expect(result.counts.all).toBe(2)
      }

      const ficha = await caller.adminBars.ficha({ barId: trial.barId })
      expect(ficha.games30d).toBe(2)
      expect(ficha.billingInterval).toBe('month')
      expect(ficha.lastGame?.title).toBe(`Campeonato ${-DAY}`)
      expect(ficha.origin).toBeNull()
    } finally {
      await trial.cleanup()
      await paying.cleanup()
      await trial.db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)
