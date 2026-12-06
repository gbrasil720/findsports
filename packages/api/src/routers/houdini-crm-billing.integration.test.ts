import { expect, test } from 'bun:test'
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
        pix: false,
        founder: false,
        leadId: lead?.id,
        paidSince: '2026-03-15'
      })
      expect(mine(pix.barId)[0]).toMatchObject({
        cents: 29_700 - 2800,
        pix: true,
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
