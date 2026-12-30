import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import type Stripe from 'stripe'
import { pixUpgradeCents } from './stripe-plan'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

// Do Pix para o cartão (WEB-536): o checkout cobra no fim do mês pago, o
// cartão confirmado cancela o Pix na AbacatePay, e nenhuma ordem de avisos
// tira o bar do ar. A AbacatePay é um dublê do `fetch`; o Stripe, objetos.

const ABACATE = 'https://api.abacatepay.com/v2'
const DAY = 24 * 3_600_000

/**
 * Dublê da AbacatePay: as assinaturas, o checkout de cada uma (`bill_<id>`,
 * com o `externalId` e o produto dele), o produto e o cancelamento.
 */
const abacate = {
  subs: new Map<
    string,
    { status: string; currentPeriodEnd: string; externalId: string }
  >(),
  cancels: [] as string[],
  down: false,
  reset() {
    this.subs.clear()
    this.cancels = []
    this.down = false
  }
}
const realFetch = globalThis.fetch
const reply = (status: number, data: unknown, error: string | null = null) =>
  new Response(JSON.stringify({ data, error }), {
    status,
    headers: { 'content-type': 'application/json' }
  })
globalThis.fetch = (async (
  input: string | URL | Request,
  init?: RequestInit
) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith(ABACATE)) return realFetch(input, init)
  const path = url.slice(ABACATE.length)
  if (path.startsWith('/subscriptions/get')) {
    const id = new URL(url).searchParams.get('id') ?? ''
    const sub = abacate.subs.get(id)
    if (!sub) return reply(404, null, 'Subscription not found')
    return reply(200, {
      id,
      checkoutId: `bill_${id}`,
      status: sub.status,
      currentPeriodEnd: sub.currentPeriodEnd,
      createdAt: '2026-10-01T00:00:00Z'
    })
  }
  if (path.startsWith('/subscriptions/checkouts/get')) {
    const id = new URL(url).searchParams.get('id') ?? ''
    const sub = abacate.subs.get(id.replace(/^bill_/, ''))
    if (!sub) return reply(404, null, 'Checkout not found')
    // `onside:<bar>:<plano>:<f|t>:<nonce>[:y]` → `<plano>_[founder_]<ciclo>`
    const [, , plan, kind, , year] = sub.externalId.split(':')
    const product = `${plan}_${kind === 'f' ? 'founder_' : ''}${year ? 'yearly' : 'monthly'}`
    return reply(200, {
      id,
      externalId: sub.externalId,
      items: [{ id: `prod_${product}`, quantity: 1 }]
    })
  }
  if (path.startsWith('/products/get')) {
    const ext = new URL(url).searchParams.get('externalId')
    return reply(200, { id: `prod_${ext}` })
  }
  if (path === '/subscriptions/cancel') {
    const { id } = JSON.parse(String(init?.body)) as { id: string }
    abacate.cancels.push(id)
    if (abacate.down) return reply(502, null, 'Bad gateway')
    const sub = abacate.subs.get(id)
    if (!sub) return reply(404, null, 'Subscription not found')
    if (sub.status !== 'ACTIVE') {
      return reply(400, null, 'Subscription is not active')
    }
    sub.status = 'CANCELLED'
    return reply(200, { id, status: 'CANCELLED' })
  }
  return reply(404, null, `rota não dublada: ${path}`)
}) as typeof fetch

async function setup() {
  const [{ db, eq, inArray }, { user }, { bar, subscription }, sync, pix, co] =
    await Promise.all([
      import('@findsports_oficial/db'),
      import('@findsports_oficial/db/schema/auth'),
      import('@findsports_oficial/db/schema/platform'),
      import('./stripe-sync'),
      import('./pix-sync'),
      import('./stripe-checkout')
    ])
  const { stripeClient } = await import('./stripe-client')
  const userIds: string[] = []

  /** Bar no ar pagando Pix: ativo, ciclo pago até `paidUntil`. */
  async function createPixBar(opts: { founder?: boolean; paidUntil: Date }) {
    const userId = crypto.randomUUID()
    const barId = crypto.randomUUID()
    const customerId = `cus_${userId}`
    const pixId = `subs_${barId.slice(0, 8)}`
    await db.insert(user).values({
      id: userId,
      name: 'Dono WEB-536',
      email: `${userId}@integration.invalid`,
      emailVerified: true,
      role: 'pub',
      stripeCustomerId: customerId
    })
    userIds.push(userId)
    await db.insert(bar).values({
      id: barId,
      userId,
      name: 'Bar do Pix',
      address: 'Rua descartável, 1',
      neighborhood: 'Teste',
      city: 'Teste',
      latitude: '-35.75000000',
      longitude: '-37.25000000',
      isActive: true
    })
    await db.insert(subscription).values({
      barId,
      status: 'active',
      plan: 'pro',
      provider: 'abacatepay',
      externalSubscriptionId: pixId,
      currentPeriodEnd: opts.paidUntil,
      monthlyDiscountReais: opts.founder ? 28 : 0
    })
    const externalId = `onside:${barId}:pro:${opts.founder ? 'f' : 't'}:abcd1234`
    abacate.subs.set(pixId, {
      status: 'ACTIVE',
      currentPeriodEnd: opts.paidUntil.toISOString(),
      externalId
    })
    return {
      owner: { id: userId, name: 'Dono WEB-536' },
      userId,
      barId,
      customerId,
      pixId,
      externalId
    }
  }

  async function stateOf(barId: string) {
    const row = await db.query.bar.findFirst({
      where: eq(bar.id, barId),
      with: { subscription: true }
    })
    const sub = row?.subscription
    return {
      isActive: row?.isActive,
      status: sub?.status ?? null,
      plan: sub?.plan ?? null,
      provider: sub?.provider ?? null,
      externalSubscriptionId: sub?.externalSubscriptionId ?? null,
      cancelAt: sub?.cancelAt ?? null
    }
  }

  async function cleanup() {
    if (userIds.length > 0) {
      await db.delete(user).where(inArray(user.id, userIds))
    }
  }

  async function setDiscount(barId: string, reais: number) {
    await db
      .update(subscription)
      .set({ monthlyDiscountReais: reais })
      .where(eq(subscription.barId, barId))
  }

  async function discountOf(barId: string) {
    const row = await db.query.subscription.findFirst({
      where: eq(subscription.barId, barId)
    })
    return row?.monthlyDiscountReais ?? null
  }

  return {
    ...sync,
    ...pix,
    ...co,
    stripeClient,
    createPixBar,
    stateOf,
    discountOf,
    setDiscount,
    cleanup
  }
}

/** Assinatura do cartão como o checkout a cria: em teste até o fim do Pix. */
function cardSubscription(o: {
  id: string
  customerId: string
  userId: string
  trialEnd: Date
  status?: Stripe.Subscription.Status
  upgradeCents?: number
  founderCoupon?: string
  /** Primeira fatura (a da diferença): paga por padrão. */
  firstInvoice?: 'paid' | 'open'
  /** Nasceu do `startCardFromPix` (padrão) ou de um checkout do plugin. */
  fromPix?: boolean
}) {
  return {
    id: o.id,
    status: o.status ?? 'trialing',
    cancel_at: null,
    cancel_at_period_end: false,
    customer: o.customerId,
    metadata: {
      userId: o.userId,
      ...(o.fromPix === false ? {} : { cardFromPix: '1' }),
      ...(o.upgradeCents ? { pixUpgradeCents: String(o.upgradeCents) } : {}),
      ...(o.founderCoupon ? { founderCoupon: o.founderCoupon } : {})
    },
    latest_invoice: {
      id: 'in_first',
      status: o.firstInvoice ?? 'paid',
      amount_paid: o.firstInvoice === 'open' ? 0 : (o.upgradeCents ?? 0)
    },
    default_payment_method: 'pm_card_1',
    discounts: [],
    items: {
      data: [
        {
          current_period_end: Math.floor(o.trialEnd.getTime() / 1000),
          price: { id: 'price_elite', lookup_key: 'elite_monthly' }
        }
      ]
    }
  } as unknown as Stripe.Subscription
}

const context = isDisposableTestDatabase() ? await setup() : null
function ready() {
  if (!context) throw new Error('banco descartável indisponível')
  return context
}
afterEach(() => abacate.reset())
afterAll(async () => {
  globalThis.fetch = realFetch
  await context?.cleanup()
})

integrationTest(
  'checkout: o cartão só cobra quando acaba o mês pago no Pix',
  async () => {
    const { checkoutParamsFor, createPixBar } = ready()
    const paidUntil = new Date(Date.now() + 20 * DAY)
    const { owner } = await createPixBar({ paidUntil })
    const client = {
      coupons: {
        retrieve: async (id: string) =>
          id === 'fundador_anual' ? { times_redeemed: 0 } : { valid: true }
      }
    } as unknown as Stripe

    for (const annual of [false, true]) {
      const params = await checkoutParamsFor(owner, null, client, { annual })
      expect(params.subscription_data).toEqual({
        trial_end: Math.floor(paidUntil.getTime() / 1000)
      })
    }
  }
)

integrationTest(
  'checkout: fundador do Pix leva a vaga para o cartão mesmo com as vagas cheias',
  async () => {
    const { checkoutParamsFor, createPixBar, FOUNDER_SEATS } = ready()
    const founder = await createPixBar({
      founder: true,
      paidUntil: new Date(Date.now() + 20 * DAY)
    })
    const other = await createPixBar({
      paidUntil: new Date(Date.now() + 20 * DAY)
    })
    const client = {
      coupons: { retrieve: async () => ({ valid: true }) }
    } as unknown as Stripe
    // Cartão + Pix fecham as 100 vagas, contando o fundador deste teste.
    const countSeats = async () => FOUNDER_SEATS
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const kept = await checkoutParamsFor(founder.owner, null, client, {
        countSeats
      })
      expect(kept.discounts).toEqual([{ coupon: 'eM7dQpMF' }])
      const full = await checkoutParamsFor(other.owner, null, client, {
        countSeats
      })
      expect(full.discounts).toBeUndefined()
    } finally {
      error.mockRestore()
    }
  }
)

integrationTest(
  'cartão confirmado: cancela o Pix uma vez só e o bar segue no ar',
  async () => {
    const { applyStripeSubscription, createPixBar, stateOf } = ready()
    const paidUntil = new Date(Date.now() + 20 * DAY)
    const bar = await createPixBar({ paidUntil })
    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil
    })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      // `checkout.session.completed` e `customer.subscription.created` chegam
      // os dois; repetidos também.
      await applyStripeSubscription(card)
      await applyStripeSubscription(card)
      await applyStripeSubscription(card)
    } finally {
      log.mockRestore()
    }

    expect(abacate.cancels).toEqual([bar.pixId])
    expect(abacate.subs.get(bar.pixId)?.status).toBe('CANCELLED')
    expect(await stateOf(bar.barId)).toEqual({
      isActive: true,
      status: 'trialing',
      plan: 'elite',
      provider: 'stripe',
      externalSubscriptionId: card.id,
      cancelAt: null
    })
  }
)

integrationTest(
  'AbacatePay fora do ar: o webhook falha, o bar fica no Pix e a próxima entrega conclui',
  async () => {
    const { applyStripeSubscription, createPixBar, stateOf } = ready()
    const paidUntil = new Date(Date.now() + 20 * DAY)
    const bar = await createPixBar({ paidUntil })
    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil
    })

    abacate.down = true
    await expect(applyStripeSubscription(card)).rejects.toThrow()
    expect(await stateOf(bar.barId)).toMatchObject({
      isActive: true,
      status: 'active',
      plan: 'pro',
      provider: 'abacatepay',
      externalSubscriptionId: bar.pixId
    })

    abacate.down = false
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await applyStripeSubscription(card)
    } finally {
      log.mockRestore()
    }
    expect(abacate.subs.get(bar.pixId)?.status).toBe('CANCELLED')
    expect(await stateOf(bar.barId)).toMatchObject({
      isActive: true,
      provider: 'stripe',
      externalSubscriptionId: card.id
    })
  }
)

integrationTest(
  'fora de ordem: o cancelado do Pix depois do cartão não derruba nada',
  async () => {
    const { applyStripeSubscription, applyPixSubscription, createPixBar } =
      ready()
    const paidUntil = new Date(Date.now() + 20 * DAY)
    const bar = await createPixBar({ paidUntil })
    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil
    })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await applyStripeSubscription(card)
    } finally {
      log.mockRestore()
    }

    expect(
      await applyPixSubscription(
        bar.pixId,
        bar.externalId,
        'subscription.cancelled'
      )
    ).toBeNull()
    expect(await ready().stateOf(bar.barId)).toMatchObject({
      isActive: true,
      status: 'trialing',
      provider: 'stripe',
      externalSubscriptionId: card.id,
      cancelAt: null
    })
  }
)

integrationTest(
  'fora de ordem: o cancelado do Pix antes do cartão segura o bar até o fim do mês pago',
  async () => {
    const {
      applyStripeSubscription,
      applyPixSubscription,
      createPixBar,
      stateOf
    } = ready()
    const paidUntil = new Date(Date.now() + 20 * DAY)
    const bar = await createPixBar({ paidUntil })
    // O Pix já cancelado na AbacatePay (pelo app do banco, ou o aviso do
    // nosso cancelamento chegando antes de o cartão gravar).
    const pixSub = abacate.subs.get(bar.pixId)
    if (pixSub) pixSub.status = 'CANCELLED'

    await applyPixSubscription(
      bar.pixId,
      bar.externalId,
      'subscription.cancelled'
    )
    expect(await stateOf(bar.barId)).toMatchObject({
      isActive: true,
      status: 'active',
      provider: 'abacatepay'
    })

    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil
    })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      // Cancelar de novo responde "not active": conta como feito.
      await applyStripeSubscription(card)
    } finally {
      log.mockRestore()
    }
    expect(await stateOf(bar.barId)).toEqual({
      isActive: true,
      status: 'trialing',
      plan: 'elite',
      provider: 'stripe',
      externalSubscriptionId: card.id,
      cancelAt: null
    })
  }
)

for (const [name, days] of [
  ['vencido', -1],
  ['com mês pago', 20]
] as const) {
  integrationTest(
    `compra na App Store no meio do aviso de Pix cancelado (${name}): a compra fica`,
    async () => {
      const { applyPixSubscription, createPixBar, stateOf } = ready()
      const { db, eq } = await import('@findsports_oficial/db')
      const { subscription } = await import(
        '@findsports_oficial/db/schema/platform'
      )
      const bar = await createPixBar({
        paidUntil: new Date(Date.now() + days * DAY)
      })
      const pixSub = abacate.subs.get(bar.pixId)
      if (pixSub) pixSub.status = 'CANCELLED'
      const table = db.query.subscription
      const read = table.findFirst.bind(table)
      // O aviso lê a linha ainda no Pix; a compra grava antes de ele escrever.
      const spy = spyOn(table, 'findFirst').mockImplementationOnce(((
        config: Parameters<typeof read>[0]
      ) =>
        read(config).then(async (row) => {
          await db
            .update(subscription)
            .set({
              provider: 'app_store',
              externalSubscriptionId: `otxn_${bar.barId}`
            })
            .where(eq(subscription.barId, bar.barId))
          return row
        })) as never)
      try {
        await applyPixSubscription(
          bar.pixId,
          bar.externalId,
          'subscription.cancelled'
        )
        expect(spy).toHaveBeenCalledTimes(1)
      } finally {
        spy.mockRestore()
      }
      expect(await stateOf(bar.barId)).toMatchObject({
        isActive: true,
        status: 'active',
        provider: 'app_store',
        cancelAt: null
      })
    }
  )
}

for (const provider of ['abacatepay', 'stripe'] as const) {
  integrationTest(
    `fim da assinatura (${provider}) com a compra da App Store gravando: o bar fica no ar`,
    async () => {
      const {
        applyPixSubscription,
        applyStripeSubscription,
        createPixBar,
        stateOf
      } = ready()
      const { db, eq } = await import('@findsports_oficial/db')
      const tables = await import('@findsports_oficial/db/schema/platform')
      const paidUntil = new Date(Date.now() - DAY)
      const bar = await createPixBar({ paidUntil })
      const card = cardSubscription({
        id: `sub_${bar.barId}`,
        customerId: bar.customerId,
        userId: bar.userId,
        trialEnd: paidUntil,
        status: 'canceled'
      })
      const pixSub = abacate.subs.get(bar.pixId)
      if (pixSub) pixSub.status = 'CANCELLED'
      if (provider === 'stripe') {
        await db
          .update(tables.subscription)
          .set({ provider, externalSubscriptionId: card.id })
          .where(eq(tables.subscription.barId, bar.barId))
      }
      // A compra trava o bar antes de gravar; o fim chega nesse meio.
      let ending: Promise<unknown> = Promise.resolve()
      await db.transaction(async (tx) => {
        await tx
          .select({ id: tables.bar.id })
          .from(tables.bar)
          .where(eq(tables.bar.id, bar.barId))
          .for('update')
        ending = (
          provider === 'stripe'
            ? applyStripeSubscription(card)
            : applyPixSubscription(
                bar.pixId,
                bar.externalId,
                'subscription.cancelled'
              )
        ).catch((error: unknown) => error)
        await Bun.sleep(150)
        // Sem o bar na mão, o fim não gravou nem travou a assinatura.
        const [untouched] = await tx
          .select({ status: tables.subscription.status })
          .from(tables.subscription)
          .where(eq(tables.subscription.barId, bar.barId))
          .for('update', { noWait: true })
        expect(untouched?.status).toBe('active')
        await tx
          .update(tables.subscription)
          .set({
            status: 'active',
            provider: 'app_store',
            externalSubscriptionId: `otxn_${bar.barId}`
          })
          .where(eq(tables.subscription.barId, bar.barId))
        await tx
          .update(tables.bar)
          .set({ isActive: true })
          .where(eq(tables.bar.id, bar.barId))
      })
      await ending
      expect(await stateOf(bar.barId)).toMatchObject({
        isActive: true,
        status: 'active',
        provider: 'app_store'
      })
    }
  )
}

/** Stripe que guarda as chamadas de assinatura e de checkout. */
function recordingStripe() {
  const calls: { op: string; args: unknown[] }[] = []
  const client = {
    coupons: {
      retrieve: async (id: string) =>
        id === 'fundador_anual' ? { times_redeemed: 0 } : { valid: true }
    },
    customers: {
      create: async (...args: unknown[]) => {
        calls.push({ op: 'customer', args })
        return { id: `cus_new_${crypto.randomUUID().slice(0, 6)}` }
      },
      retrieve: async () => ({ deleted: false, address: { line1: 'x' } }),
      update: async () => ({}),
      listTaxIds: async () => ({ data: [] })
    },
    prices: {
      list: async (params: { lookup_keys: string[] }) => ({
        data: [{ id: `price_${params.lookup_keys[0]}` }]
      })
    },
    checkout: {
      sessions: {
        create: async (params: unknown) => {
          calls.push({ op: 'session', args: [params] })
          return { url: 'https://checkout.stripe.test/cs_1' }
        }
      }
    },
    subscriptions: {
      update: async (...args: unknown[]) => {
        calls.push({ op: 'update', args })
        const [id, params] = args as [string, { discounts: unknown[] }]
        return { ...lastSubscription, id, discounts: params.discounts }
      },
      cancel: async (...args: unknown[]) => {
        calls.push({ op: 'cancel', args })
        return { id: args[0], status: 'canceled' }
      }
    }
  } as unknown as Stripe
  let lastSubscription: object = {}
  return {
    client,
    calls,
    remember: (sub: object) => {
      lastSubscription = sub
    }
  }
}

type SessionParams = {
  line_items: {
    price?: string
    quantity: number
    price_data?: { unit_amount: number }
  }[]
  discounts?: unknown
  allow_promotion_codes?: boolean
  cancel_url: string
  subscription_data: { trial_end: number; metadata: Record<string, string> }
}

integrationTest(
  'subida: a diferença é um item avulso da sessão, cobrado no checkout, e o cupom vai para depois',
  async () => {
    const { createPixBar, startCardFromPix } = ready()
    const paidUntil = new Date(Date.now() + 15 * DAY)
    const { owner } = await createPixBar({ paidUntil })
    const stripe = recordingStripe()

    const { url } = await startCardFromPix(
      { ...owner, email: `${owner.id}@integration.invalid` },
      { plan: 'elite' },
      stripe.client,
      'https://app.test'
    )
    expect(url).toBe('https://checkout.stripe.test/cs_1')
    const session = stripe.calls.find((c) => c.op === 'session')
      ?.args[0] as SessionParams
    const expected = pixUpgradeCents({
      currentMonthlyReais: 147,
      newMonthlyReais: 269,
      paidUntil
    })
    expect(session.line_items[0]).toEqual({
      price: 'price_elite_monthly',
      quantity: 1
    })
    const charged = session.line_items[1]?.price_data?.unit_amount ?? 0
    expect(Math.abs(charged - expected)).toBeLessThanOrEqual(1)
    // Sem cupom nem código na sessão: tirariam o desconto do item avulso.
    expect(session.discounts).toBeUndefined()
    expect(session.allow_promotion_codes).toBeUndefined()
    expect(session.subscription_data).toMatchObject({
      trial_end: Math.floor(paidUntil.getTime() / 1000),
      metadata: {
        pixUpgradeCents: String(charged),
        founderCoupon: 'eM7dQpMF',
        cardFromPix: '1',
        userId: owner.id
      }
    })
    expect(session.cancel_url).toBe(
      'https://app.test/plan?troca=cartao&para=elite'
    )
    // O dono já tinha cliente no Stripe: é o mesmo, para o plugin achá-lo.
    expect(stripe.calls.filter((c) => c.op === 'customer')).toHaveLength(0)
  }
)

integrationTest(
  'mesmo plano: só a mensalidade, com o cupom na sessão e nada cobrado hoje',
  async () => {
    const { createPixBar, startCardFromPix } = ready()
    const paidUntil = new Date(Date.now() + 15 * DAY)
    const { owner } = await createPixBar({ paidUntil })
    const stripe = recordingStripe()

    await startCardFromPix(
      { ...owner, email: `${owner.id}@integration.invalid` },
      { plan: 'pro' },
      stripe.client,
      'https://app.test'
    )
    const session = stripe.calls.find((c) => c.op === 'session')
      ?.args[0] as SessionParams
    expect(session.line_items).toHaveLength(1)
    expect(session.discounts).toEqual([{ coupon: 'eM7dQpMF' }])
    expect(session.subscription_data.metadata.pixUpgradeCents).toBeUndefined()
    // Sem diferença, o marcador é o que deixa o webhook trocar o Pix.
    expect(session.subscription_data.metadata.cardFromPix).toBe('1')
  }
)

integrationTest(
  'sem a chave da AbacatePay, ou sem Pix ativo: recusa antes do Stripe',
  async () => {
    const { createPixBar, startCardFromPix, CardFromPixRefusal } = ready()
    const { owner } = await createPixBar({
      paidUntil: new Date(Date.now() + 15 * DAY)
    })
    const stripe = recordingStripe()
    const who = { ...owner, email: `${owner.id}@integration.invalid` }
    await expect(
      startCardFromPix(who, { plan: 'elite' }, stripe.client, 'https://a', {
        pixCancellable: false
      })
    ).rejects.toBeInstanceOf(CardFromPixRefusal)
    await expect(
      startCardFromPix(
        { id: crypto.randomUUID(), name: 'x', email: 'x@y.invalid' },
        { plan: 'elite' },
        stripe.client,
        'https://a'
      )
    ).rejects.toBeInstanceOf(CardFromPixRefusal)
    expect(stripe.calls).toHaveLength(0)
  }
)

integrationTest(
  'diferença sem pagar: o Pix fica, o plano não muda e a assinatura do cartão é cancelada',
  async () => {
    const { applyStripeSubscription, createPixBar, stateOf } = ready()
    const paidUntil = new Date(Date.now() + 15 * DAY)
    const bar = await createPixBar({ paidUntil })
    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil,
      upgradeCents: 7285,
      firstInvoice: 'open'
    })
    const stripe = recordingStripe()
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      // Repetido e fora de ordem: nunca troca nada.
      expect(await applyStripeSubscription(card, stripe.client)).toBeNull()
      expect(await applyStripeSubscription(card, stripe.client)).toBeNull()
    } finally {
      error.mockRestore()
    }

    expect(abacate.cancels).toEqual([])
    expect(abacate.subs.get(bar.pixId)?.status).toBe('ACTIVE')
    expect(stripe.calls.filter((c) => c.op === 'cancel')[0]?.args[0]).toBe(
      card.id
    )
    expect(await stateOf(bar.barId)).toEqual({
      isActive: true,
      status: 'active',
      plan: 'pro',
      provider: 'abacatepay',
      externalSubscriptionId: bar.pixId,
      cancelAt: null
    })

    // O `deleted` do cartão cancelado chega depois: não é a assinatura do bar.
    expect(
      await applyStripeSubscription(
        { ...card, status: 'canceled' } as Stripe.Subscription,
        stripe.client
      )
    ).toBeNull()
    expect(await stateOf(bar.barId)).toMatchObject({
      isActive: true,
      provider: 'abacatepay',
      plan: 'pro'
    })
  }
)

integrationTest(
  'diferença paga: cupom de fundador na assinatura, Pix cancelado e a linha vira do cartão',
  async () => {
    const { applyStripeSubscription, createPixBar, stateOf } = ready()
    const paidUntil = new Date(Date.now() + 15 * DAY)
    const bar = await createPixBar({ paidUntil })
    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil,
      upgradeCents: 7285,
      founderCoupon: 'eM7dQpMF'
    })
    const stripe = recordingStripe()
    stripe.remember(card)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await applyStripeSubscription(card, stripe.client)
      await applyStripeSubscription(card, stripe.client)
    } finally {
      log.mockRestore()
    }

    const updates = stripe.calls.filter((c) => c.op === 'update')
    expect(updates).toHaveLength(1)
    expect(updates[0]?.args).toEqual([
      card.id,
      {
        discounts: [{ coupon: 'eM7dQpMF' }],
        expand: ['discounts.source.coupon']
      },
      { idempotencyKey: `pix-founder-${card.id}` }
    ])
    expect(abacate.cancels).toEqual([bar.pixId])
    expect(await stateOf(bar.barId)).toMatchObject({
      isActive: true,
      plan: 'elite',
      provider: 'stripe',
      externalSubscriptionId: card.id
    })
  }
)

/** Cupom de fundador valendo no Stripe, ou o Stripe fora do ar. */
function couponWithSeats(client: Stripe, state: 'valid' | 'down') {
  return spyOn(client.coupons, 'retrieve').mockImplementation((async () => {
    if (state === 'down') throw new Error('timeout')
    return { valid: true }
  }) as unknown as typeof client.coupons.retrieve)
}

/** O bar autoriza um Pix novo de fundador (troca de plano para o Elite). */
function founderPix(bar: { barId: string }, paidUntil: Date) {
  const id = `subs_f_${bar.barId.slice(0, 8)}`
  const externalId = `onside:${bar.barId}:elite:f:abcd1234`
  abacate.subs.set(id, {
    status: 'ACTIVE',
    currentPeriodEnd: paidUntil.toISOString(),
    externalId
  })
  return { id, externalId }
}

integrationTest(
  'vagas contadas pelo banco: Pix e cartão de fundador, mensal e anual, uma por bar',
  async () => {
    const { createPixBar, founderSeatCount, setDiscount } = ready()
    const paidUntil = new Date(Date.now() + 30 * DAY)
    const before = await founderSeatCount()
    await createPixBar({ founder: true, paidUntil })
    const annual = await createPixBar({ paidUntil })
    await setDiscount(annual.barId, 280)
    // Código promocional de outro valor não é vaga.
    const promo = await createPixBar({ paidUntil })
    await setDiscount(promo.barId, 15)
    expect(await founderSeatCount()).toBe(before + 2)
  }
)

integrationTest(
  'Pix de fundador pago depois de esgotar: honrado, e o que passou vai ao log',
  async () => {
    const { applyPixSubscription, createPixBar, discountOf, founderSeatCount } =
      ready()
    const paidUntil = new Date(Date.now() + 30 * DAY)
    const a = await createPixBar({ paidUntil })
    const b = await createPixBar({ paidUntil })
    // Os dois abriram o checkout de fundador com uma vaga sobrando; a conta
    // é a do banco, com o teto logo acima do que já existe.
    const limit = (await founderSeatCount()) + 1
    const seatsFull = async () => (await founderSeatCount()) >= limit
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const bar of [a, b]) {
        const pix = founderPix(bar, paidUntil)
        await applyPixSubscription(
          pix.id,
          pix.externalId,
          'subscription.completed',
          { seatsFull }
        )
      }
      // Ninguém avisou que as vagas acabaram: os dois ficam com o preço de
      // fundador (dono, 15/11/2026), e o segundo vai ao log para o dono.
      expect([await discountOf(a.barId), await discountOf(b.barId)]).toEqual([
        28, 28
      ])
      const overflow = error.mock.calls
        .map((c) => JSON.parse(String(c[0])))
        .filter((e) => e.event === 'pix_founder_seat_overflow')
      expect(overflow.map((e) => e.barId)).toEqual([b.barId])
    } finally {
      error.mockRestore()
    }
  }
)

integrationTest(
  'vaga de fundador: quem já a tem no Pix renova sem conferir; Stripe sem responder não trava o aviso',
  async () => {
    const { applyPixSubscription, createPixBar, discountOf, stripeClient } =
      ready()
    const paidUntil = new Date(Date.now() + 30 * DAY)
    const founder = await createPixBar({ founder: true, paidUntil })
    const seats = couponWithSeats(stripeClient, 'valid')
    try {
      await applyPixSubscription(
        founder.pixId,
        founder.externalId,
        'subscription.renewed'
      )
      expect(await discountOf(founder.barId)).toBe(28)
      expect(seats).not.toHaveBeenCalled()
    } finally {
      seats.mockRestore()
    }

    const other = await createPixBar({ paidUntil })
    const down = couponWithSeats(stripeClient, 'down')
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const pix = founderPix(other, paidUntil)
      await applyPixSubscription(
        pix.id,
        pix.externalId,
        'subscription.completed'
      )
      expect(await discountOf(other.barId)).toBe(28)
      expect(
        error.mock.calls.some((c) =>
          String(c[0]).includes('pix_founder_seat_unverified')
        )
      ).toBe(true)
    } finally {
      down.mockRestore()
      error.mockRestore()
    }
  }
)

integrationTest(
  'founderCoupon que não veio do startCardFromPix não vira desconto',
  async () => {
    const { applyStripeSubscription, createPixBar, stateOf } = ready()
    const paidUntil = new Date(Date.now() + 15 * DAY)
    for (const metadata of [
      // Pela metadata do /subscription/upgrade, sem a diferença da subida.
      { founderCoupon: 'fundador_anual' },
      // O cupom anual numa assinatura mensal.
      { upgradeCents: 7285, founderCoupon: 'fundador_anual' }
    ]) {
      const bar = await createPixBar({ paidUntil })
      const card = cardSubscription({
        id: `sub_${bar.barId}`,
        customerId: bar.customerId,
        userId: bar.userId,
        trialEnd: paidUntil,
        ...metadata
      })
      const stripe = recordingStripe()
      stripe.remember(card)
      const log = spyOn(console, 'log').mockImplementation(() => {})
      const error = spyOn(console, 'error').mockImplementation(() => {})
      try {
        await applyStripeSubscription(card, stripe.client)
        expect(
          error.mock.calls.some((c) =>
            String(c[0]).includes('pix_upgrade_coupon_untrusted')
          )
        ).toBe(true)
      } finally {
        log.mockRestore()
        error.mockRestore()
      }
      expect(stripe.calls.filter((c) => c.op === 'update')).toHaveLength(0)
      expect(await stateOf(bar.barId)).toMatchObject({ provider: 'stripe' })
    }
  }
)

integrationTest(
  'checkout do plugin concluído por cima de um Pix vivo: cancelado, e o Pix fica',
  async () => {
    const { applyStripeSubscription, createPixBar, stateOf } = ready()
    const paidUntil = new Date(Date.now() + 15 * DAY)
    const bar = await createPixBar({ paidUntil })
    // Aberto no teste do cadastro, pago depois de o Pix ser autorizado.
    const card = cardSubscription({
      id: `sub_${bar.barId}`,
      customerId: bar.customerId,
      userId: bar.userId,
      trialEnd: paidUntil,
      fromPix: false
    })
    const stripe = recordingStripe()
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await applyStripeSubscription(card, stripe.client)).toBeNull()
      expect(
        error.mock.calls.some((c) => String(c[0]).includes('pix_card_over_pix'))
      ).toBe(true)
    } finally {
      error.mockRestore()
    }
    expect(abacate.cancels).toEqual([])
    expect(stripe.calls.filter((c) => c.op === 'cancel')[0]?.args[0]).toBe(
      card.id
    )
    expect(await stateOf(bar.barId)).toMatchObject({
      isActive: true,
      plan: 'pro',
      provider: 'abacatepay',
      externalSubscriptionId: bar.pixId
    })
  }
)
