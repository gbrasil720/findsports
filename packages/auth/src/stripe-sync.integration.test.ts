import { afterAll, expect, spyOn, test } from 'bun:test'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import type Stripe from 'stripe'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

async function setup() {
  const [{ db, eq, inArray }, { user }, { bar, subscription }, sync] =
    await Promise.all([
      import('@findsports_oficial/db'),
      import('@findsports_oficial/db/schema/auth'),
      import('@findsports_oficial/db/schema/platform'),
      import('./stripe-sync')
    ])
  const userIds: string[] = []

  async function createBar(
    trial?: { plan: 'starter' | 'pro' | 'elite'; currentPeriodEnd: Date } | null
  ) {
    const userId = crypto.randomUUID()
    const barId = crypto.randomUUID()
    const customerId = `cus_${userId}`
    await db.insert(user).values({
      id: userId,
      name: 'Dono WEB-31',
      email: `${userId}@integration.invalid`,
      emailVerified: true,
      role: 'pub',
      stripeCustomerId: customerId
    })
    userIds.push(userId)
    await db.insert(bar).values({
      id: barId,
      userId,
      name: 'Bar do webhook',
      address: 'Rua descartável, 1',
      neighborhood: 'Teste',
      city: 'Teste',
      latitude: '-35.75000000',
      longitude: '-37.25000000',
      isActive: Boolean(trial)
    })
    if (trial) {
      await db
        .insert(subscription)
        .values({ barId, status: 'trialing', ...trial })
    }
    return { userId, barId, customerId }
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
      currentPeriodEnd: sub?.currentPeriodEnd?.toISOString() ?? null,
      cancelAt: sub?.cancelAt?.toISOString() ?? null,
      monthlyDiscountReais: sub?.monthlyDiscountReais ?? null
    }
  }

  async function cleanup() {
    // `bar` e `subscription` caem em cascata com o dono.
    if (userIds.length > 0) {
      await db.delete(user).where(inArray(user.id, userIds))
    }
  }

  return { ...sync, createBar, stateOf, cleanup }
}

const periodEnd = new Date('2027-02-05T12:00:00.000Z')

/** Assinatura como `stripe.subscriptions.retrieve` devolve, só o que lemos. */
function stripeSubscription(options: {
  id: string
  status: Stripe.Subscription.Status
  lookupKey?: string | null
  customerId: string
  userId?: string
  founderDiscount?: boolean
  /** Desconto do cupom, em centavos; o de fundador do anual é 28000. */
  amountOff?: number
  cancelAt?: Date
  cancelAtPeriodEnd?: boolean
}) {
  return {
    id: options.id,
    status: options.status,
    cancel_at: options.cancelAt
      ? Math.floor(options.cancelAt.getTime() / 1000)
      : null,
    cancel_at_period_end: options.cancelAtPeriodEnd ?? false,
    customer: options.customerId,
    metadata: options.userId ? { userId: options.userId } : {},
    discounts: options.founderDiscount
      ? [
          {
            coupon: { amount_off: options.amountOff ?? 2800, currency: 'brl' }
          }
        ]
      : [],
    items: {
      data: [
        {
          current_period_end: Math.floor(periodEnd.getTime() / 1000),
          price: { id: 'price_1', lookup_key: options.lookupKey ?? null }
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
afterAll(async () => {
  await context?.cleanup()
})

integrationTest(
  'checkout no teste grátis: guarda o cartão, troca o plano e mantém o bar no ar',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar({
      plan: 'elite',
      currentPeriodEnd: periodEnd
    })
    const sub = stripeSubscription({
      id: `sub_${owner.barId}`,
      status: 'trialing',
      lookupKey: 'pro_monthly',
      customerId: owner.customerId,
      userId: owner.userId
    })

    await applyStripeSubscription(sub)
    const expected = {
      isActive: true,
      status: 'trialing',
      plan: 'pro',
      provider: 'stripe',
      externalSubscriptionId: sub.id,
      currentPeriodEnd: periodEnd.toISOString(),
      cancelAt: null,
      monthlyDiscountReais: 0
    } as const
    expect(await stateOf(owner.barId)).toEqual(expected)

    // O mesmo evento de novo grava o mesmo estado: idempotente.
    await applyStripeSubscription(sub)
    expect(await stateOf(owner.barId)).toEqual(expected)
  }
)

// WEB-442: o desconto de fundador do anual fica gravado por fatura, e o
// painel tira do ano: R$ 1.470 − R$ 280 = R$ 1.190, 10 × o mensal de fundador.
integrationTest(
  'anual com o cupom de fundador do anual: grava os R$ 280 do ano',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar({ plan: 'pro', currentPeriodEnd: periodEnd })
    const sub = stripeSubscription({
      id: `sub_${owner.barId}`,
      status: 'trialing',
      lookupKey: 'pro_yearly',
      customerId: owner.customerId,
      userId: owner.userId,
      founderDiscount: true,
      amountOff: 28000
    })
    await applyStripeSubscription(sub)
    expect((await stateOf(owner.barId)).monthlyDiscountReais).toBe(280)
  }
)

// WEB-442: o anual é o mesmo plano; limites e recursos não mudam.
integrationTest(
  'checkout anual no teste grátis: o preço anual vira o mesmo plano, sem desconto',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar({
      plan: 'starter',
      currentPeriodEnd: periodEnd
    })
    const sub = stripeSubscription({
      id: `sub_${owner.barId}`,
      status: 'trialing',
      lookupKey: 'pro_yearly',
      customerId: owner.customerId,
      userId: owner.userId
    })

    await applyStripeSubscription(sub)
    expect(await stateOf(owner.barId)).toEqual({
      isActive: true,
      status: 'trialing',
      plan: 'pro',
      provider: 'stripe',
      externalSubscriptionId: sub.id,
      currentPeriodEnd: periodEnd.toISOString(),
      cancelAt: null,
      monthlyDiscountReais: 0
    })
  }
)

integrationTest(
  'bar sem assinatura: o primeiro pagamento cria a linha e publica o bar',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar(null)
    // Sem `metadata.userId`: assinatura criada por fora do nosso checkout, o
    // dono é achado pelo cliente do Stripe.
    await applyStripeSubscription(
      stripeSubscription({
        id: `sub_${owner.barId}`,
        status: 'active',
        lookupKey: 'starter_monthly',
        customerId: owner.customerId
      })
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      isActive: true,
      status: 'active',
      plan: 'starter',
      provider: 'stripe',
      monthlyDiscountReais: 0
    })
  }
)

integrationTest(
  'desconto de fundador na assinatura grava monthlyDiscountReais',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar(null)
    await applyStripeSubscription(
      stripeSubscription({
        id: `sub_${owner.barId}`,
        status: 'active',
        lookupKey: 'elite_monthly',
        customerId: owner.customerId,
        userId: owner.userId,
        founderDiscount: true
      })
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      plan: 'elite',
      monthlyDiscountReais: 28
    })
  }
)

integrationTest(
  'checkout inicial com cupom de fundador: o desconto fica gravado já no primeiro evento, sem customer.subscription.updated (WEB-355)',
  async () => {
    const { syncStripeEvent, createBar, stateOf } = ready()
    const owner = await createBar({
      plan: 'elite',
      currentPeriodEnd: periodEnd
    })
    const id = `sub_${owner.barId}`
    const base = stripeSubscription({
      id,
      status: 'trialing',
      lookupKey: 'elite_monthly',
      customerId: owner.customerId,
      userId: owner.userId
    })
    // Formato da API que o SDK fixa (2026-08-26.dahlia): o cupom vem em
    // `source.coupon`, e só quando a leitura pede a expansão. Sem ela, e no
    // corpo de todo evento, `discounts` é uma lista de ids.
    const unexpanded = { ...base, discounts: ['di_early_bird'] }
    const expanded = {
      ...base,
      discounts: [
        {
          id: 'di_early_bird',
          source: {
            type: 'coupon',
            coupon: { id: 'eM7dQpMF', amount_off: 2800, currency: 'brl' }
          }
        }
      ]
    }
    const client = {
      subscriptions: {
        retrieve: async (_id: string, params?: { expand?: string[] }) =>
          params?.expand?.includes('discounts.source.coupon')
            ? expanded
            : unexpanded
      },
      customers: { update: async () => ({}) }
    } as unknown as Stripe
    const event = (type: string, object: unknown) =>
      ({ type, data: { object } }) as unknown as Stripe.Event

    // Os dois eventos do checkout inicial, na ordem em que o Stripe os manda.
    await syncStripeEvent(
      event('customer.subscription.created', unexpanded),
      client
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      status: 'trialing',
      plan: 'elite',
      externalSubscriptionId: id,
      monthlyDiscountReais: 28
    })

    await syncStripeEvent(
      event('checkout.session.completed', {
        mode: 'subscription',
        subscription: id,
        customer: owner.customerId
      }),
      client
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      monthlyDiscountReais: 28
    })
  }
)

integrationTest(
  'ciclo de vida: recusa vira past_due, encerramento tira o bar do ar',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const base = {
      id: `sub_${owner.barId}`,
      lookupKey: 'elite_monthly',
      customerId: owner.customerId,
      userId: owner.userId
    }

    await applyStripeSubscription(
      stripeSubscription({ ...base, status: 'active' })
    )
    for (const status of ['past_due', 'unpaid'] as const) {
      await applyStripeSubscription(stripeSubscription({ ...base, status }))
      expect(await stateOf(owner.barId)).toMatchObject({
        isActive: true,
        status: 'past_due',
        plan: 'elite'
      })
    }

    // WEB-60: cancelada e pausada saem do ar, cada uma com o seu status, e o
    // plano contratado continua gravado.
    for (const [status, local] of [
      ['paused', 'inactive'],
      ['canceled', 'cancelled']
    ] as const) {
      await applyStripeSubscription(stripeSubscription({ ...base, status }))
      expect(await stateOf(owner.barId)).toMatchObject({
        isActive: false,
        status: local,
        plan: 'elite'
      })
      // Evento repetido grava o mesmo estado.
      await applyStripeSubscription(stripeSubscription({ ...base, status }))
      expect(await stateOf(owner.barId)).toMatchObject({
        isActive: false,
        status: local
      })
    }
  }
)

integrationTest(
  'cancelamento agendado no portal grava cancelAt, e reativar zera (WEB-335)',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const base = {
      id: `sub_${owner.barId}`,
      status: 'active' as const,
      lookupKey: 'starter_monthly',
      customerId: owner.customerId,
      userId: owner.userId
    }
    const cancelAt = new Date('2027-01-20T22:54:00.000Z')

    // Billing `flexible`: o portal grava a data e deixa a flag falsa.
    await applyStripeSubscription(stripeSubscription({ ...base, cancelAt }))
    // Agendado não é encerrado: o bar segue no ar, com o plano ativo.
    expect(await stateOf(owner.barId)).toMatchObject({
      isActive: true,
      status: 'active',
      cancelAt: cancelAt.toISOString()
    })

    // "Não cancelar assinatura" no portal zera os dois campos.
    await applyStripeSubscription(stripeSubscription(base))
    expect(await stateOf(owner.barId)).toMatchObject({
      status: 'active',
      cancelAt: null
    })

    // Billing clássico: só a flag, e o fim é o do período.
    await applyStripeSubscription(
      stripeSubscription({ ...base, cancelAtPeriodEnd: true })
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      status: 'active',
      cancelAt: periodEnd.toISOString()
    })

    await applyStripeSubscription(stripeSubscription(base))
    expect(await stateOf(owner.barId)).toMatchObject({ cancelAt: null })
  }
)

integrationTest(
  'encerramento atrasado da assinatura antiga não derruba a nova',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const base = {
      lookupKey: 'pro_monthly',
      customerId: owner.customerId,
      userId: owner.userId
    }
    await applyStripeSubscription(
      stripeSubscription({
        ...base,
        id: `sub_nova_${owner.barId}`,
        status: 'active'
      })
    )
    for (const status of ['canceled', 'paused'] as const) {
      await applyStripeSubscription(
        stripeSubscription({
          ...base,
          id: `sub_antiga_${owner.barId}`,
          status
        })
      )
      expect(await stateOf(owner.barId)).toMatchObject({
        isActive: true,
        status: 'active',
        externalSubscriptionId: `sub_nova_${owner.barId}`
      })
    }
  }
)

integrationTest(
  'quem cancelou e contrata de novo volta ao ar com a assinatura nova',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const base = {
      lookupKey: 'pro_monthly',
      customerId: owner.customerId,
      userId: owner.userId
    }
    const old = { ...base, id: `sub_antiga_${owner.barId}` }
    await applyStripeSubscription(
      stripeSubscription({ ...old, status: 'active' })
    )
    await applyStripeSubscription(
      stripeSubscription({ ...old, status: 'canceled' })
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      isActive: false,
      status: 'cancelled'
    })

    await applyStripeSubscription(
      stripeSubscription({
        ...base,
        id: `sub_nova_${owner.barId}`,
        status: 'active'
      })
    )
    // O cancelamento da antiga, entregue de novo, não derruba a nova.
    await applyStripeSubscription(
      stripeSubscription({ ...old, status: 'canceled' })
    )
    expect(await stateOf(owner.barId)).toMatchObject({
      isActive: true,
      status: 'active',
      externalSubscriptionId: `sub_nova_${owner.barId}`
    })
  }
)

integrationTest(
  'preço desconhecido, checkout incompleto e cliente sem bar não gravam nada',
  async () => {
    const { applyStripeSubscription, createBar, stateOf } = ready()
    const owner = await createBar({
      plan: 'elite',
      currentPeriodEnd: periodEnd
    })
    const before = await stateOf(owner.barId)
    const base = {
      id: `sub_${owner.barId}`,
      customerId: owner.customerId,
      userId: owner.userId
    }

    // Produto fora do catálogo nunca vira plano, nem o padrão (WEB-194).
    await applyStripeSubscription(
      stripeSubscription({
        ...base,
        status: 'active',
        lookupKey: 'outro_plano'
      })
    )
    // Pagamento que não concluiu não pode derrubar o teste grátis do cadastro.
    for (const status of ['incomplete', 'incomplete_expired'] as const) {
      await applyStripeSubscription(
        stripeSubscription({ ...base, status, lookupKey: 'starter_monthly' })
      )
    }
    expect(await stateOf(owner.barId)).toEqual(before)

    // Assinatura feita por fora (Payment Link), de cliente que não é de bar
    // nenhum: responde sem lançar, para o Stripe não ficar reenviando.
    await applyStripeSubscription(
      stripeSubscription({
        id: 'sub_orfa',
        status: 'active',
        lookupKey: 'starter_monthly',
        customerId: 'cus_de_ninguem'
      })
    )
    expect(await stateOf(owner.barId)).toEqual(before)
  }
)

integrationTest(
  'motivo do cancelamento vai ao Stripe só com o cancelamento feito, uma vez e sem sobrescrever o do portal (WEB-445)',
  async () => {
    const { syncStripeEvent, createBar } = ready()
    const { db } = await import('@findsports_oficial/db')
    const { subscriptionCancelReason } = await import(
      '@findsports_oficial/db/schema/platform'
    )
    const owner = await createBar(null)
    const id = `sub_${owner.barId}`
    const requestedAt = new Date()
    const minutes = (n: number) => new Date(requestedAt.getTime() + n * 60_000)
    // Um de semanas atrás (de outra tentativa), o desta vez, e um escolhido
    // depois do pedido, que não é deste cancelamento.
    await db.insert(subscriptionCancelReason).values([
      {
        barId: owner.barId,
        plan: 'pro',
        reason: 'too_expensive',
        createdAt: minutes(-60 * 24 * 20)
      },
      {
        barId: owner.barId,
        plan: 'pro',
        reason: 'low_traffic',
        createdAt: minutes(-2)
      },
      {
        barId: owner.barId,
        plan: 'pro',
        reason: 'paused',
        createdAt: minutes(30)
      }
    ])

    // O dublê do Stripe: devolve o estado atual e guarda o que se grava nele.
    let current: Record<string, unknown> = {}
    const updates: { id: string; params: Record<string, unknown> }[] = []
    const client = {
      subscriptions: {
        retrieve: async () => current,
        update: async (subId: string, params: Record<string, unknown>) => {
          updates.push({ id: subId, params })
          current = { ...current, ...params }
          return current
        }
      },
      customers: { update: async () => ({}) }
    } as unknown as Stripe
    const deliver = (state: Record<string, unknown>) => {
      current = {
        ...stripeSubscription({
          id,
          status: 'active',
          lookupKey: 'pro_monthly',
          customerId: owner.customerId,
          userId: owner.userId
        }),
        cancellation_details: { feedback: null, comment: null, reason: null },
        canceled_at: null,
        ...state
      }
      return syncStripeEvent(
        {
          type: 'customer.subscription.updated',
          data: { object: current }
        } as unknown as Stripe.Event,
        client
      )
    }
    const cancelAt = Math.floor(periodEnd.getTime() / 1000)
    const canceledAt = Math.floor(requestedAt.getTime() / 1000)

    // Abriu o portal e desistiu: nada vai ao Stripe.
    await deliver({})
    expect(updates).toEqual([])

    // Cancelou no portal: vai o motivo desta vez, com o texto da tela.
    await deliver({ cancel_at: cancelAt, canceled_at: canceledAt })
    expect(updates).toEqual([
      {
        id,
        params: {
          cancellation_details: {
            feedback: 'other',
            comment: 'Motivo escolhido no app: Pouco movimento'
          }
        }
      }
    ])

    // O mesmo evento de novo, e o que a nossa gravação dispara: nada novo.
    await syncStripeEvent(
      {
        type: 'customer.subscription.updated',
        data: { object: current }
      } as unknown as Stripe.Event,
      client
    )
    expect(updates).toHaveLength(1)

    // O portal trouxe o motivo dele: não sobrescreve.
    updates.length = 0
    await deliver({
      cancel_at_period_end: true,
      canceled_at: canceledAt,
      cancellation_details: { feedback: 'unused', comment: null, reason: null }
    })
    expect(updates).toEqual([])

    // Encerrada de vez também conta; motivo de semanas antes do pedido, não.
    await deliver({ status: 'canceled', canceled_at: canceledAt })
    expect(updates).toHaveLength(1)
    updates.length = 0
    await deliver({
      status: 'canceled',
      canceled_at: canceledAt - 60 * 60 * 24 * 10
    })
    expect(updates).toEqual([])
  }
)

/**
 * Dublê do Stripe com a assinatura num preço, um cupom de fundador e, se
 * pedido, outro desconto: o `update` aplica a lista que recebe (`discount`
 * mantém um que existe, `coupon` cria um novo) e as leituras seguintes já a
 * veem. `refuse` recusa criar desconto com cupom.
 */
function portalSwitch(o: {
  id: string
  customerId: string
  userId: string
  interval: 'month' | 'year'
  coupon: 'eM7dQpMF' | 'fundador_anual'
  otherDiscount?: boolean
  refuse?: boolean
}) {
  const couponObject = (id: string) => ({
    id,
    amount_off:
      id === 'fundador_anual' ? 28000 : id === 'eM7dQpMF' ? 2800 : 500,
    currency: 'brl'
  })
  const discount = (id: string, coupon: string) => ({
    id,
    source: { type: 'coupon', coupon: couponObject(coupon) }
  })
  let discounts = [
    discount('di_founder', o.coupon),
    ...(o.otherDiscount ? [discount('di_other', 'OUTRO5')] : [])
  ]
  const updates: unknown[][] = []
  const lookupKey = o.interval === 'year' ? 'elite_yearly' : 'elite_monthly'
  const current = () =>
    ({
      ...stripeSubscription({
        id: o.id,
        status: 'active',
        customerId: o.customerId,
        userId: o.userId,
        lookupKey
      }),
      discounts,
      items: {
        data: [
          {
            current_period_end: Math.floor(periodEnd.getTime() / 1000),
            price: {
              id: `price_${lookupKey}`,
              lookup_key: lookupKey,
              recurring: { interval: o.interval }
            }
          }
        ]
      }
    }) as unknown as Stripe.Subscription
  const client = {
    subscriptions: {
      retrieve: async () => current(),
      update: async (...args: unknown[]) => {
        updates.push(args)
        const params = args[1] as {
          discounts: ({ discount: string } | { coupon: string })[]
        }
        if (o.refuse && params.discounts.some((d) => 'coupon' in d)) {
          throw Object.assign(new Error('Coupon is used up'), {
            type: 'StripeInvalidRequestError'
          })
        }
        discounts = params.discounts.flatMap((d) => {
          if ('coupon' in d) return [discount(`di_new_${d.coupon}`, d.coupon)]
          const kept = discounts.find((x) => x.id === d.discount)
          return kept ? [kept] : []
        })
        return current()
      }
    },
    customers: { update: async () => ({}) }
  } as unknown as Stripe
  return { client, updates }
}

const updated = (id: string) =>
  ({
    type: 'customer.subscription.updated',
    data: { object: { id, object: 'subscription' } }
  }) as unknown as Stripe.Event

integrationTest(
  'anual trocado para mensal no portal: só o cupom de R$ 280 vira o de fundador do mês',
  async () => {
    const { syncStripeEvent, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const id = `sub_${owner.barId}`
    const stripe = portalSwitch({
      id,
      customerId: owner.customerId,
      userId: owner.userId,
      interval: 'month',
      coupon: 'fundador_anual',
      otherDiscount: true
    })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await syncStripeEvent(updated(id), stripe.client)
      // Repetido: já certo, nada a trocar.
      await syncStripeEvent(updated(id), stripe.client)
    } finally {
      log.mockRestore()
    }
    expect(stripe.updates).toEqual([
      [
        id,
        {
          // O outro desconto fica; só o de fundador muda.
          discounts: [{ discount: 'di_other' }, { coupon: 'eM7dQpMF' }],
          expand: ['discounts.source.coupon']
        },
        { idempotencyKey: `fix-coupon:${id}:price_elite_monthly:di_founder` }
      ]
    ])
    // R$ 28 do fundador + R$ 5 do outro.
    expect(await stateOf(owner.barId)).toMatchObject({
      plan: 'elite',
      monthlyDiscountReais: 33
    })
  }
)

integrationTest(
  'mensal com cupom do mês num preço anual: vira o fundador_anual',
  async () => {
    const { syncStripeEvent, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const id = `sub_${owner.barId}`
    const stripe = portalSwitch({
      id,
      customerId: owner.customerId,
      userId: owner.userId,
      interval: 'year',
      coupon: 'eM7dQpMF'
    })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await syncStripeEvent(updated(id), stripe.client)
    } finally {
      log.mockRestore()
    }
    expect(stripe.updates).toHaveLength(1)
    expect(await stateOf(owner.barId)).toMatchObject({
      monthlyDiscountReais: 280
    })
  }
)

integrationTest(
  'cupom do intervalo recusado pelo Stripe: o errado sai mesmo assim, o resto fica e vai ao log',
  async () => {
    const { syncStripeEvent, createBar, stateOf } = ready()
    const owner = await createBar(null)
    const id = `sub_${owner.barId}`
    const stripe = portalSwitch({
      id,
      customerId: owner.customerId,
      userId: owner.userId,
      interval: 'month',
      coupon: 'fundador_anual',
      otherDiscount: true,
      refuse: true
    })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await syncStripeEvent(updated(id), stripe.client)
      expect(
        error.mock.calls.some((c) =>
          String(c[0]).includes('stripe_founder_coupon_interval_refused')
        )
      ).toBe(true)
    } finally {
      log.mockRestore()
      error.mockRestore()
    }
    expect(stripe.updates.at(-1)?.[1]).toEqual({
      discounts: [{ discount: 'di_other' }],
      expand: ['discounts.source.coupon']
    })
    // Nunca os R$ 280 numa fatura mensal: só o outro desconto.
    expect(await stateOf(owner.barId)).toMatchObject({
      monthlyDiscountReais: 5
    })
  }
)

// Comercial do Houdini: `paid_since` é o primeiro pagamento, gravado uma vez.
async function paidSinceIn(barId: string) {
  const { db, eq } = await import('@findsports_oficial/db')
  const { subscription } = await import(
    '@findsports_oficial/db/schema/platform'
  )
  const row = await db.query.subscription.findFirst({
    where: eq(subscription.barId, barId)
  })
  return row?.paidSince?.toISOString() ?? null
}

integrationTest(
  'primeiro pagamento: paid_since pelo fim do teste, e evento repetido ou atrasado não muda',
  async () => {
    const { applyStripeSubscription, createBar } = ready()
    const owner = await createBar({ plan: 'pro', currentPeriodEnd: periodEnd })
    const trialEnd = Math.floor(Date.parse('2026-11-20T15:00:00Z') / 1000)
    const trialing = {
      ...stripeSubscription({
        id: `sub_${owner.barId}`,
        status: 'trialing',
        lookupKey: 'pro_monthly',
        customerId: owner.customerId,
        userId: owner.userId
      }),
      trial_end: trialEnd,
      start_date: trialEnd - 86_400 * 30
    } as Stripe.Subscription

    await applyStripeSubscription(trialing)
    expect(await paidSinceIn(owner.barId)).toBeNull()

    const active = { ...trialing, status: 'active' } as Stripe.Subscription
    await applyStripeSubscription(active)
    expect(await paidSinceIn(owner.barId)).toBe('2026-11-20T15:00:00.000Z')

    // Repetido, atrasado (de volta a `trialing`) e uma assinatura nova do
    // mesmo bar meses depois: a data fica.
    await applyStripeSubscription(active)
    await applyStripeSubscription(trialing)
    await applyStripeSubscription({
      ...active,
      trial_end: null,
      start_date: trialEnd + 86_400 * 90
    } as Stripe.Subscription)
    expect(await paidSinceIn(owner.barId)).toBe('2026-11-20T15:00:00.000Z')
  }
)

integrationTest(
  'pago sem teste: paid_since é o começo da assinatura',
  async () => {
    const { applyStripeSubscription, createBar } = ready()
    const owner = await createBar(null)
    await applyStripeSubscription({
      ...stripeSubscription({
        id: `sub_${owner.barId}`,
        status: 'active',
        lookupKey: 'starter_monthly',
        customerId: owner.customerId,
        userId: owner.userId
      }),
      trial_end: null,
      start_date: Math.floor(Date.parse('2026-12-01T10:00:00Z') / 1000)
    } as Stripe.Subscription)
    expect(await paidSinceIn(owner.barId)).toBe('2026-12-01T10:00:00.000Z')
  }
)
