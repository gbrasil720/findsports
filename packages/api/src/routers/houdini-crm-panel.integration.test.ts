import { expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  crmCallSession,
  crmEvent,
  crmLead,
  crmTask
} from '@findsports_oficial/db/schema/crm'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import { subscription } from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { mrrOf } from './houdini-numbers'
import { contextFor, load, refusal, seedBar } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest('Painel do Comercial: só admin entra', async () => {
  const { appRouter } = await load()
  const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
  expect(
    (await refusal(fan.houdiniCrmPanel.overview({ year: 2026, month: 3 }))).code
  ).toBe('FORBIDDEN')
  expect(
    (
      await refusal(
        fan.houdiniCrmPanel.sessions.save({
          startedAt: new Date().toISOString(),
          durationSeconds: 60,
          calls: 1
        })
      )
    ).code
  ).toBe('FORBIDDEN')
})

integrationTest(
  'Painel do Comercial: faturamento dos bares ligados, metas e sessão',
  async () => {
    const { db, appRouter } = await load()
    const adminId = crypto.randomUUID()
    await db.insert(user).values({
      id: adminId,
      name: 'Admin do Painel',
      email: `${adminId}@integration.invalid`,
      emailVerified: true,
      role: 'admin'
    })
    const admin = appRouter.createCaller(contextFor(adminId, 'admin'))
    const now = new Date()
    const thisMonth = {
      year: Number(brasiliaDay(now).slice(0, 4)),
      month: Number(brasiliaDay(now).slice(5, 7))
    }
    const march = { year: 2026, month: 3 }

    const card = await seedBar('pro', 'active', null)
    const pix = await seedBar('elite', 'active', null)
    const loose = await seedBar('starter', 'active', null)
    const leads: string[] = []
    try {
      const beforeMarch = await admin.houdiniCrmPanel.overview(march)
      const before = await admin.houdiniCrmPanel.overview(thisMonth)

      // Cartão: pago desde 15/3 (`paid_since`, gravada pelo webhook).
      await db
        .update(subscription)
        .set({
          provider: 'stripe',
          externalSubscriptionId: `sub_${crypto.randomUUID()}`,
          monthlyDiscountReais: 0,
          paidSince: new Date('2026-03-15T15:00:00Z')
        })
        .where(eq(subscription.barId, card.barId))
      // Pix de fundador, pago desde 10/3.
      await db
        .update(subscription)
        .set({
          provider: 'abacatepay',
          externalSubscriptionId: `pix_${crypto.randomUUID()}`,
          monthlyDiscountReais: 28,
          paidSince: new Date('2026-03-10T15:00:00Z')
        })
        .where(eq(subscription.barId, pix.barId))
      // Pago, mas sem lead ligado: fora do Comercial.
      await db
        .update(subscription)
        .set({
          provider: 'stripe',
          externalSubscriptionId: `sub_${crypto.randomUUID()}`,
          paidSince: new Date('2026-03-15T15:00:00Z')
        })
        .where(eq(subscription.barId, loose.barId))

      for (const [company, barId] of [
        ['Boteco do Cartão', card.barId],
        ['Bar do Pix', pix.barId],
        // Dois leads no mesmo bar: a assinatura conta uma vez.
        ['Bar do Pix, outra filial', pix.barId]
      ] as const) {
        const { id } = await admin.houdiniCrm.create({
          companyName: company,
          contactName: 'Contato'
        })
        leads.push(id)
        await admin.houdiniCrm.linkBar({ id, barId })
      }
      const [first] = leads as [string]
      await admin.houdiniCrm.interactions.add({
        leadId: first,
        kind: 'note',
        body: 'Mandou o cardápio'
      })
      await admin.houdiniCrm.interactions.add({
        leadId: first,
        kind: 'call',
        body: 'Ligou'
      })
      // Troca de etapa não é prospecção, mas fecha o negócio.
      await admin.houdiniCrm.update({ id: first, status: 'closed' })
      await admin.houdiniCrm.update({
        id: leads[1] as string,
        status: 'negotiation'
      })
      await db.insert(crmEvent).values([
        {
          title: 'Reunião no bar',
          category: 'Reunião',
          startsAt: new Date(now.getTime() + 86_400_000),
          endsAt: new Date(now.getTime() + 90_000_000),
          createdBy: adminId
        },
        {
          title: 'Visita',
          category: 'Visita',
          startsAt: new Date(now.getTime() + 86_400_000),
          endsAt: new Date(now.getTime() + 90_000_000),
          createdBy: adminId
        }
      ])
      await db.insert(crmTask).values({
        leadId: first,
        title: 'Ligar de volta',
        dueAt: new Date('2000-01-01T12:00:00Z')
      })

      expect(
        (
          await refusal(
            admin.houdiniCrmPanel.sessions.save({
              startedAt: now.toISOString(),
              durationSeconds: 0,
              calls: 0
            })
          )
        ).code
      ).toBe('BAD_REQUEST')
      // Há 10 min, mas nunca ontem: logo depois da meia-noite de Brasília ela
      // não contaria em "hoje".
      const startedAt = Math.max(
        now.getTime() - 600_000,
        brasiliaDayStart(brasiliaDay(now)).getTime()
      )
      const { id: sessionId } = await admin.houdiniCrmPanel.sessions.save({
        startedAt: new Date(startedAt).toISOString(),
        durationSeconds: 600,
        calls: 3
      })

      const afterMarch = await admin.houdiniCrmPanel.overview(march)
      const after = await admin.houdiniCrmPanel.overview(thisMonth)

      const cardMrr = mrrOf({
        plan: 'pro',
        provider: 'stripe',
        discount: 0,
        pixInterval: 'month',
        cardInterval: null
      })
      const pixMrr = mrrOf({
        plan: 'elite',
        provider: 'abacatepay',
        discount: 28,
        pixInterval: 'month',
        cardInterval: null
      })
      const r = (o: typeof after) => o.revenue
      expect(
        r(afterMarch).newSubscriptions - r(beforeMarch).newSubscriptions
      ).toBe(2)
      expect(
        Math.abs(
          r(afterMarch).newRevenue -
            r(beforeMarch).newRevenue -
            (cardMrr + pixMrr)
        )
      ).toBeLessThanOrEqual(1)
      const marchPoint = (o: typeof after) =>
        o.revenue.byMonth.find((m) => m.day === '2026-03-01')?.n ?? 0
      expect(
        Math.abs(
          marchPoint(afterMarch) - marchPoint(beforeMarch) - (cardMrr + pixMrr)
        )
      ).toBeLessThanOrEqual(1)
      expect(r(after).payingBars - r(before).payingBars).toBe(2)
      expect(
        Math.abs(r(after).mrr - r(before).mrr - (cardMrr + pixMrr))
      ).toBeLessThanOrEqual(1)
      expect(r(after).totalLeads - r(before).totalLeads).toBe(3)
      expect(r(after).closedLeads - r(before).closedLeads).toBe(1)
      expect(after.top.map((t) => t.barId)).toEqual(
        expect.arrayContaining([card.barId, pix.barId])
      )
      expect(after.top.map((t) => t.barId)).not.toContain(loose.barId)

      expect(after.prospecting.week - before.prospecting.week).toBe(2)
      expect(after.prospecting.month - before.prospecting.month).toBe(2)
      expect(after.calls.week - before.calls.week).toBe(4)
      expect(after.calls.today - before.calls.today).toBe(4)
      expect(after.closed - before.closed).toBe(1)
      expect(after.newLeads - before.newLeads).toBe(3)
      expect(after.meetings - before.meetings).toBe(1)
      const open = (o: typeof after, status: string) =>
        o.pipeline.find((p) => p.status === status)?.n ?? 0
      expect(open(after, 'lead') - open(before, 'lead')).toBe(1)
      expect(open(after, 'negotiation') - open(before, 'negotiation')).toBe(1)
      expect(after.pipeline.map((p) => p.status)).not.toContain('closed')
      expect(after.nextTask?.title).toBe('Ligar de volta')

      const [logged] = await db
        .select()
        .from(adminAction)
        .where(eq(adminAction.targetId, sessionId))
      expect(logged).toMatchObject({
        kind: 'crm.call_session',
        actorId: adminId,
        targetType: 'crm',
        detail: { calls: 3, durationSeconds: 600 }
      })
    } finally {
      await db
        .delete(crmCallSession)
        .where(eq(crmCallSession.createdBy, adminId))
      await db.delete(crmEvent).where(eq(crmEvent.createdBy, adminId))
      if (leads.length)
        await db.delete(crmLead).where(inArray(crmLead.id, leads))
      await card.cleanup()
      await pix.cleanup()
      await loose.cleanup()
      await db.delete(user).where(eq(user.id, adminId))
    }
  }
)
