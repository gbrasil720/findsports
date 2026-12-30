import { afterAll, expect, spyOn, test } from 'bun:test'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import type Stripe from 'stripe'
import type { AppStoreEvent } from './app-store-webhook'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

// Assinatura pela App Store (WEB-475): o aviso do Superwall vira a linha de
// `subscription`, em qualquer ordem, e nunca há duas assinaturas vivas.

const DAY = 24 * 3_600_000

async function setup() {
  const [
    { db, eq, inArray },
    { user },
    { bar, subscription },
    app,
    stripe,
    del
  ] = await Promise.all([
    import('@findsports_oficial/db'),
    import('@findsports_oficial/db/schema/auth'),
    import('@findsports_oficial/db/schema/platform'),
    import('./app-store-webhook'),
    import('./stripe-sync'),
    import('./account-deletion')
  ])
  const userIds: string[] = []

  /** Bar com o teste do cadastro vencido e fora do ar: quem compra no app. */
  async function createBar(
    row: Partial<typeof subscription.$inferInsert> = {}
  ) {
    const userId = crypto.randomUUID()
    const barId = crypto.randomUUID()
    await db.insert(user).values({
      id: userId,
      name: 'Dono WEB-475',
      email: `${userId}@integration.invalid`,
      emailVerified: true,
      role: 'pub',
      stripeCustomerId: `cus_${userId}`
    })
    userIds.push(userId)
    await db.insert(bar).values({
      id: barId,
      userId,
      name: 'Bar da App Store',
      address: 'Rua descartável, 1',
      neighborhood: 'Teste',
      city: 'Teste',
      latitude: '-35.75000000',
      longitude: '-37.25000000',
      isActive: false
    })
    await db.insert(subscription).values({
      barId,
      status: 'trialing',
      plan: 'pro',
      currentPeriodEnd: new Date(Date.now() - DAY),
      ...row
    })
    return { userId, barId, customerId: `cus_${userId}` }
  }

  async function stateOf(barId: string) {
    const row = await db.query.bar.findFirst({
      where: eq(bar.id, barId),
      with: { subscription: true }
    })
    const sub = row?.subscription
    return {
      isActive: row?.isActive,
      status: sub?.status,
      plan: sub?.plan,
      provider: sub?.provider,
      external: sub?.externalSubscriptionId,
      discount: sub?.monthlyDiscountReais,
      cancels: Boolean(sub?.cancelAt),
      paid: Boolean(sub?.paidSince)
    }
  }

  const cleanup = async () => {
    if (userIds.length) await db.delete(user).where(inArray(user.id, userIds))
  }
  return { ...app, ...stripe, ...del, createBar, stateOf, cleanup }
}

let shared: ReturnType<typeof setup> | null = null
const ctx = () => {
  shared ??= setup()
  return shared
}
afterAll(async () => {
  if (shared) await (await shared).cleanup()
})

function event(
  barId: string,
  sub: Partial<NonNullable<AppStoreEvent['subscription']>> = {},
  type = 'initial_purchase'
): AppStoreEvent {
  return {
    id: crypto.randomUUID(),
    type,
    app_user_id: barId,
    subscription: {
      subscription_id: `otxn_${barId}`,
      sequence: 1_750_000_000_000_010,
      store: 'app-store',
      environment: 'live',
      product_id: 'pro_founder_monthly',
      state: 'active',
      will_renew: true,
      offer_type: null,
      starts_at: Date.now(),
      expires_at: Date.now() + 30 * DAY,
      ...sub
    }
  }
}

integrationTest('compra, cancelamento, cobrança recusada e fim', async () => {
  const c = await ctx()
  const { barId } = await c.createBar()

  await c.applyAppStoreEvent(event(barId))
  expect(await c.stateOf(barId)).toEqual({
    isActive: true,
    status: 'active',
    plan: 'pro',
    provider: 'app_store',
    external: `otxn_${barId}`,
    discount: 28,
    cancels: false,
    paid: true
  })

  const at = (n: number) => 1_750_000_000_000_010 + n
  await c.applyAppStoreEvent(
    event(barId, { sequence: at(1), will_renew: false }, 'cancellation')
  )
  expect(await c.stateOf(barId)).toMatchObject({
    status: 'active',
    cancels: true
  })

  await c.applyAppStoreEvent(
    event(
      barId,
      { sequence: at(2), state: 'inBillingRetryPeriod' },
      'billing_issue'
    )
  )
  expect(await c.stateOf(barId)).toMatchObject({
    isActive: true,
    status: 'past_due',
    cancels: false
  })

  await c.applyAppStoreEvent(
    event(barId, { sequence: at(4), state: 'expired' }, 'expiration')
  )
  // Atrasado: a renovação de antes do fim não o ressuscita.
  await c.applyAppStoreEvent(event(barId, { sequence: at(3) }, 'renewal'))
  expect(await c.stateOf(barId)).toMatchObject({
    isActive: false,
    status: 'cancelled'
  })

  // Assinou de novo, outro plano: a Apple mantém o id da assinatura.
  await c.applyAppStoreEvent(
    event(barId, { sequence: at(5), product_id: 'elite_monthly' })
  )
  expect(await c.stateOf(barId)).toMatchObject({
    isActive: true,
    status: 'active',
    plan: 'elite',
    discount: 0
  })
})

integrationTest('não passa por cima de assinatura viva do site', async () => {
  const c = await ctx()
  const log = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const { barId } = await c.createBar({
      status: 'active',
      provider: 'stripe',
      externalSubscriptionId: `sub_${crypto.randomUUID()}`
    })
    expect(await c.applyAppStoreEvent(event(barId))).toBeNull()
    expect(await c.stateOf(barId)).toMatchObject({ provider: 'stripe' })
    expect(String(log.mock.calls[0]?.[0])).toContain(
      'app_store_over_live_subscription'
    )
  } finally {
    log.mockRestore()
  }
})

integrationTest('checkout do site pago depois é cancelado', async () => {
  const c = await ctx()
  const log = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const { barId, userId, customerId } = await c.createBar()
    await c.applyAppStoreEvent(event(barId))
    const cancelled: string[] = []
    const client = {
      subscriptions: {
        cancel: async (id: string) => {
          cancelled.push(id)
        }
      }
    } as unknown as Stripe
    await c.applyStripeSubscription(
      {
        id: 'sub_tarde',
        status: 'active',
        customer: customerId,
        metadata: { referenceId: userId },
        items: {
          data: [
            {
              current_period_end: Math.floor(Date.now() / 1000) + 86_400,
              price: { id: 'price_1', lookup_key: 'pro_monthly' }
            }
          ]
        }
      } as unknown as Stripe.Subscription,
      client
    )
    expect(cancelled).toEqual(['sub_tarde'])
    expect(await c.stateOf(barId)).toMatchObject({ provider: 'app_store' })
  } finally {
    log.mockRestore()
  }
})

integrationTest('restaurar em outra conta leva a assinatura', async () => {
  const c = await ctx()
  const a = await c.createBar()
  const b = await c.createBar()
  await c.applyAppStoreEvent(event(a.barId))
  await c.applyAppStoreEvent(
    event(
      b.barId,
      {
        subscription_id: `otxn_${a.barId}`,
        sequence: 1_750_000_000_000_011
      },
      'transferred'
    )
  )
  expect(await c.stateOf(a.barId)).toMatchObject({
    isActive: false,
    status: 'cancelled',
    external: null
  })
  expect(await c.stateOf(b.barId)).toMatchObject({
    isActive: true,
    status: 'active',
    external: `otxn_${a.barId}`
  })
})

integrationTest('excluir a conta espera o cancelamento na Apple', async () => {
  const c = await ctx()
  const { barId, userId } = await c.createBar()
  await c.applyAppStoreEvent(event(barId))
  const never = {} as Stripe
  await expect(c.endLiveSubscriptionOf(userId, never)).rejects.toMatchObject({
    body: { code: 'APP_STORE_SUBSCRIPTION' }
  })
  // Cancelada, libera na hora, com o período pago ainda correndo.
  await c.applyAppStoreEvent(
    event(barId, { sequence: 1_750_000_000_000_020, will_renew: false })
  )
  await c.endLiveSubscriptionOf(userId, never)
  await c.applyAppStoreEvent(
    event(barId, { sequence: 1_750_000_000_000_030, state: 'expired' })
  )
  await c.endLiveSubscriptionOf(userId, never)
})

integrationTest(
  'transferência sem a foto leva a assinatura gravada',
  async () => {
    const c = await ctx()
    const a = await c.createBar()
    const b = await c.createBar()
    const id = `otxn_${a.barId}`
    const transfer: AppStoreEvent = {
      id: crypto.randomUUID(),
      type: 'transferred',
      app_user_id: b.barId,
      subscription: null,
      transfer: { subscription_id: id, store: 'app-store', environment: 'live' }
    }
    const first = event(a.barId)
    await c.applyAppStoreEvent(first)
    await c.applyAppStoreEvent(transfer)
    // O aviso repetido do bar anterior não a traz de volta.
    await c.applyAppStoreEvent(event(a.barId))
    expect(await c.stateOf(a.barId)).toMatchObject({
      isActive: false,
      status: 'cancelled'
    })
    expect(await c.stateOf(b.barId)).toMatchObject({
      isActive: true,
      status: 'active',
      plan: 'pro',
      discount: 28,
      external: id
    })
    // Repetida, a transferência não sobe o número: a atualização seguinte vale.
    await c.applyAppStoreEvent(transfer)
    await c.applyAppStoreEvent(transfer)
    await c.applyAppStoreEvent(
      event(b.barId, {
        subscription_id: id,
        sequence: (first.subscription?.sequence ?? 0) + 1,
        product_id: 'elite_monthly'
      })
    )
    expect(await c.stateOf(b.barId)).toMatchObject({ plan: 'elite' })
  }
)

integrationTest(
  'transferência recusada não deixa um aviso velho religar o anterior',
  async () => {
    const c = await ctx()
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const a = await c.createBar()
      const b = await c.createBar({
        status: 'active',
        provider: 'stripe',
        externalSubscriptionId: `sub_${crypto.randomUUID()}`
      })
      await c.applyAppStoreEvent(event(a.barId))
      await c.applyAppStoreEvent(
        event(
          b.barId,
          {
            subscription_id: `otxn_${a.barId}`,
            sequence: 1_750_000_000_000_020
          },
          'transferred'
        )
      )
      await c.applyAppStoreEvent(event(a.barId))
      expect(await c.stateOf(a.barId)).toMatchObject({
        isActive: false,
        status: 'cancelled'
      })
      expect(await c.stateOf(b.barId)).toMatchObject({ provider: 'stripe' })
    } finally {
      log.mockRestore()
    }
  }
)

integrationTest('assinatura pausada do Stripe não barra a compra', async () => {
  const c = await ctx()
  const { barId } = await c.createBar({
    status: 'inactive',
    provider: 'stripe',
    externalSubscriptionId: `sub_${crypto.randomUUID()}`
  })
  await c.applyAppStoreEvent(event(barId))
  expect(await c.stateOf(barId)).toMatchObject({
    isActive: true,
    provider: 'app_store'
  })
})

integrationTest('cancelada e já vencida não religa o bar', async () => {
  const c = await ctx()
  const { barId } = await c.createBar()
  await c.applyAppStoreEvent(event(barId))
  await c.applyAppStoreEvent(
    event(barId, {
      sequence: 1_750_000_000_000_011,
      will_renew: false,
      expires_at: Date.now() - 1000
    })
  )
  expect(await c.stateOf(barId)).toMatchObject({
    isActive: false,
    status: 'cancelled',
    cancels: false
  })
})

integrationTest('compra no meio do aviso do site não é apagada', async () => {
  const c = await ctx()
  const { db, eq } = await import('@findsports_oficial/db')
  const { subscription } = await import(
    '@findsports_oficial/db/schema/platform'
  )
  const { barId, userId, customerId } = await c.createBar()
  let site: Promise<unknown> = Promise.resolve()
  await db.transaction(async (tx) => {
    await tx
      .update(subscription)
      .set({
        status: 'active',
        provider: 'app_store',
        externalSubscriptionId: `otxn_${barId}`
      })
      .where(eq(subscription.barId, barId))
    // Lê a linha de antes da compra e espera a trava para gravar.
    site = c
      .applyStripeSubscription({
        id: 'sub_corrida',
        status: 'active',
        customer: customerId,
        metadata: { referenceId: userId },
        start_date: Math.floor(Date.now() / 1000),
        items: {
          data: [
            {
              current_period_end: Math.floor(Date.now() / 1000) + 86_400,
              price: { id: 'price_1', lookup_key: 'pro_monthly' }
            }
          ]
        }
      } as unknown as Stripe.Subscription)
      .then(
        () => 'gravou',
        () => 'recusou'
      )
    await Bun.sleep(400)
  })
  expect(await site).toBe('recusou')
  expect(await c.stateOf(barId)).toMatchObject({ provider: 'app_store' })
})
