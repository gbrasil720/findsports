import { expect, spyOn, test } from 'bun:test'
import { stripeClient } from '@findsports_oficial/auth/stripe-client'
import { and, eq } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { user } from '@findsports_oficial/db/schema/auth'
import { appConfig } from '@findsports_oficial/db/schema/config'
import { crmLead } from '@findsports_oficial/db/schema/crm'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import { subscription } from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, refusal, seedBar } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest('Faturamento do Comercial: só admin entra', async () => {
  const { appRouter } = await load()
  const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
  expect((await refusal(fan.houdiniCrmBilling.overview())).code).toBe(
    'FORBIDDEN'
  )
  expect(
    (
      await refusal(
        fan.houdiniCrm.config.set({ key: 'crm.tax_rate', value: 6 })
      )
    ).code
  ).toBe('FORBIDDEN')
})

integrationTest(
  'Faturamento do Comercial: cartão e Pix de todos os bares, imposto',
  async () => {
    const { db, appRouter } = await load()
    const adminId = crypto.randomUUID()
    await db.insert(user).values({
      id: adminId,
      name: 'Admin do Faturamento',
      email: `${adminId}@integration.invalid`,
      emailVerified: true,
      role: 'admin'
    })
    const admin = appRouter.createCaller(contextFor(adminId, 'admin'))
    // Daqui a 10 dias (meio-dia de Brasília): a próxima cobrança.
    const today = brasiliaDay(new Date())
    const next = new Date(`${brasiliaDay(new Date(), 10)}T15:00:00Z`)

    const card = await seedBar('pro', 'active', next)
    const pix = await seedBar('elite', 'active', next)
    const late = await seedBar('starter', 'past_due', next)
    const trial = await seedBar('pro', 'trialing', next)
    const [lead] = await db
      .insert(crmLead)
      .values({ companyName: 'Lead do faturamento', barId: card.barId })
      .returning({ id: crmLead.id })
    try {
      await db
        .update(subscription)
        .set({
          provider: 'stripe',
          externalSubscriptionId: `sub_${crypto.randomUUID()}`,
          monthlyDiscountReais: 0,
          paidSince: new Date('2026-03-15T15:00:00Z')
        })
        .where(eq(subscription.barId, card.barId))
      await db
        .update(subscription)
        .set({
          provider: 'abacatepay',
          externalSubscriptionId: `pix_${crypto.randomUUID()}`,
          monthlyDiscountReais: 28,
          paidSince: new Date('2026-03-10T15:00:00Z')
        })
        .where(eq(subscription.barId, pix.barId))
      for (const b of [late, trial]) {
        await db
          .update(subscription)
          .set({
            provider: 'stripe',
            externalSubscriptionId: `sub_${crypto.randomUUID()}`
          })
          .where(eq(subscription.barId, b.barId))
      }

      await admin.houdiniCrm.config.set({ key: 'crm.tax_rate', value: 8.5 })
      const o = await admin.houdiniCrmBilling.overview()
      expect(o.taxRate).toBe(8.5)
      expect(o.months).toHaveLength(12)
      expect(o.months[0]?.month).toBe(today.slice(0, 7))
      expect(o.late.count).toBeGreaterThanOrEqual(1)

      const all = o.months.flatMap((m) => m.charges)
      const mine = (barId: string) => all.filter((c) => c.barId === barId)
      // Mensais: uma cobrança por mês da projeção a partir da próxima.
      expect(mine(card.barId).length).toBeGreaterThanOrEqual(11)
      expect(mine(card.barId)[0]).toMatchObject({
        cents: 14_700,
        via: 'cartão',
        founder: false,
        leadId: lead?.id,
        paidSince: '2026-03-15'
      })
      expect(mine(pix.barId)[0]).toMatchObject({
        cents: 29_700 - 2800,
        via: 'Pix',
        founder: true,
        leadId: null
      })
      // Teste com cartão entra a partir do fim dele; atrasada fica fora.
      expect(mine(trial.barId)[0]?.day).toBe(brasiliaDay(next))
      expect(mine(late.barId)).toEqual([])

      for (const m of o.months) {
        expect(m.tax).toBe(Math.round((m.gross * 850) / 10_000))
        expect(m.net).toBe(m.gross - m.tax)
      }

      expect(
        (
          await refusal(
            admin.houdiniCrm.config.set({ key: 'crm.tax_rate', value: 101 })
          )
        ).code
      ).toBe('BAD_REQUEST')
      const [logged] = await db
        .select({ after: adminAction.after })
        .from(adminAction)
        .where(
          and(
            eq(adminAction.actorId, adminId),
            eq(adminAction.targetId, 'crm.tax_rate')
          )
        )
      expect(logged?.after).toEqual({ value: 8.5 })
    } finally {
      await db.delete(appConfig).where(eq(appConfig.key, 'crm.tax_rate'))
      if (lead) await db.delete(crmLead).where(eq(crmLead.id, lead.id))
      for (const b of [card, pix, late, trial]) await b.cleanup()
      await db.delete(user).where(eq(user.id, adminId))
    }
  }
)

/** Fatura paga como o Stripe lista, só com o que o app lê. */
const paidInvoice = (fields: {
  id: string
  paidAt: Date
  cents: number
  credited?: number
  subscription?: string
  customer: string
}) => ({
  id: fields.id,
  status: 'paid',
  created: Math.floor(fields.paidAt.getTime() / 1000) - 3600,
  amount_paid: fields.cents,
  post_payment_credit_notes_amount: fields.credited ?? 0,
  status_transitions: { paid_at: Math.floor(fields.paidAt.getTime() / 1000) },
  customer: fields.customer,
  parent: fields.subscription
    ? { subscription_details: { subscription: fields.subscription } }
    : null
})

integrationTest(
  'Faturamento do Comercial: realizado do Stripe e da AbacatePay, por mês',
  async () => {
    const { db, appRouter } = await load()
    const { env } = await import('@findsports_oficial/env/server')
    const keys = env as { STRIPE_SECRET_KEY?: string }
    const adminId = crypto.randomUUID()
    await db.insert(user).values({
      id: adminId,
      name: 'Admin do realizado',
      email: `${adminId}@integration.invalid`,
      emailVerified: true,
      role: 'admin'
    })
    const admin = appRouter.createCaller(contextFor(adminId, 'admin'))
    const card = await seedBar('pro', 'active', null)
    const byCustomer = await seedBar('pro', 'active', null)
    const pix = await seedBar('elite', 'active', null)
    const subId = `sub_${crypto.randomUUID()}`
    const customerId = `cus_${crypto.randomUUID()}`
    const now = new Date()
    const today = brasiliaDay(now)
    // Meio-dia de Brasília do dia 2 do mês passado e de hoje.
    // Pelo mês de Brasília: no fim do mês o UTC já virou e cairia no mês atual.
    const lastMonth = new Date(
      Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 2, 15)
    )
    const earlierToday = new Date(`${today}T03:30:00Z`)

    const realKey = keys.STRIPE_SECRET_KEY
    keys.STRIPE_SECRET_KEY = 'sk_test_integracao'
    const list = spyOn(stripeClient.invoices, 'list').mockImplementation(
      ((params: { status?: string }) => {
        expect(params.status).toBe('paid')
        const data = [
          paidInvoice({
            id: 'in_assinatura',
            paidAt: lastMonth,
            cents: 14_700,
            subscription: subId,
            customer: 'cus_outro'
          }),
          paidInvoice({
            id: 'in_cliente',
            paidAt: earlierToday,
            cents: 14_700,
            credited: 4_700,
            subscription: 'sub_antiga',
            customer: customerId
          }),
          paidInvoice({
            id: 'in_desconhecido',
            paidAt: earlierToday,
            cents: 9_900,
            customer: 'cus_sem_bar'
          })
        ]
        return { autoPagingToArray: async () => data }
      }) as never
    )

    const checkout = `bill_${crypto.randomUUID().slice(0, 8)}`
    const realFetch = globalThis.fetch
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1]
    ) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      const reply = (data: unknown, status = 200) =>
        Promise.resolve(
          Response.json(
            { data, error: status === 200 ? null : 'erro', success: true },
            { status }
          )
        )
      if (url.pathname.endsWith('/v2/bank-statement/list')) {
        expect(url.searchParams.get('endDate')).toBe(today)
        return reply([
          {
            id: 'tran_pago',
            createdAt: lastMonth.toISOString(),
            checkoutId: checkout,
            movements: [
              {
                amount: 26_900,
                category: 'transaction',
                balanceEffect: 'credit'
              },
              { amount: 80, category: 'fee', balanceEffect: 'debit' }
            ]
          },
          {
            id: 'tran_saque',
            createdAt: lastMonth.toISOString(),
            checkoutId: null,
            movements: [
              { amount: 50_000, category: 'withdrawal', balanceEffect: 'debit' }
            ]
          }
        ])
      }
      if (url.pathname.endsWith('/v2/subscriptions/checkouts/get')) {
        return reply({
          id: checkout,
          externalId: `onside:${pix.barId}:elite:f:abcd1234`
        })
      }
      return realFetch(input, init)
    }) as typeof fetch)

    try {
      await db
        .update(subscription)
        .set({ provider: 'stripe', externalSubscriptionId: subId })
        .where(eq(subscription.barId, card.barId))
      await db
        .update(user)
        .set({ stripeCustomerId: customerId })
        .where(eq(user.id, byCustomer.ownerId))

      const r = await admin.houdiniCrmBilling.received({ fresh: true })
      expect(r.missing).toEqual([])
      expect(r.any).toBe(true)
      expect(r.months).toHaveLength(13)
      const [past, current] = [r.months[11], r.months[12]]
      expect(current?.month).toBe(today.slice(0, 7))

      expect(past?.payments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'in_assinatura',
            barId: card.barId,
            pix: false,
            cents: 14_700,
            url: 'https://dashboard.stripe.com/test/invoices/in_assinatura'
          }),
          expect.objectContaining({
            id: 'tran_pago',
            barId: pix.barId,
            pix: true,
            cents: 26_900,
            url: null
          })
        ])
      )
      expect(past?.gross).toBe(14_700 + 26_900)
      // O reembolso sai do valor; quem não é bar conta como não encontrado.
      expect(current?.payments).toEqual([
        expect.objectContaining({
          id: 'in_cliente',
          barId: byCustomer.barId,
          cents: 10_000
        }),
        expect.objectContaining({
          id: 'in_desconhecido',
          barId: null,
          barName: null
        })
      ])
      expect(current?.gross).toBe(19_900)

      // Sem `fresh`, a mesma leitura sai do cache: o Stripe não é chamado.
      const calls = list.mock.calls.length
      await admin.houdiniCrmBilling.received()
      expect(list.mock.calls.length).toBe(calls)

      // Falha do provedor é erro da leitura, sem meio caixa.
      list.mockImplementation((() => ({
        autoPagingToArray: async () => {
          throw new Error('Stripe fora do ar')
        }
      })) as never)
      expect(
        (await refusal(admin.houdiniCrmBilling.received({ fresh: true }))).code
      ).toBe('INTERNAL_SERVER_ERROR')

      // Sem a chave do Stripe, o Stripe fica de fora e a AbacatePay segue.
      keys.STRIPE_SECRET_KEY = undefined
      const off = await admin.houdiniCrmBilling.received({ fresh: true })
      expect(off.missing).toEqual(['stripe'])
      expect(off.months[11]?.gross).toBe(26_900)
    } finally {
      list.mockRestore()
      fetchSpy.mockRestore()
      keys.STRIPE_SECRET_KEY = realKey
      for (const b of [card, byCustomer, pix]) await b.cleanup()
      await db.delete(user).where(eq(user.id, adminId))
    }
  }
)
