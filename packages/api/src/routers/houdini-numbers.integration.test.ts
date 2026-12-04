import { expect, test } from 'bun:test'
import { eq } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { attendance } from '@findsports_oficial/db/schema/attendance'
import { session, stripeSubscription } from '@findsports_oficial/db/schema/auth'
import { subscription } from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, refusal, seedBar } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest(
  'Números: torcedores, série do dia, funil e receita',
  async () => {
    const { appRouter } = await load()
    const admin = appRouter.createCaller(
      contextFor(crypto.randomUUID(), 'admin')
    )
    const before = await admin.houdini.numeros.overview({ days: 7 })

    // Cada limpeza entra logo depois do que ela desfaz, e todas rodam mesmo
    // se uma falhar.
    const cleanups: Array<() => Promise<unknown>> = []
    const stripeId = `sub_${crypto.randomUUID()}`
    let failure: unknown
    try {
      // Pro anual no cartão, com desconto de fundador: (147 − 28) × 10 / 12.
      const card = await seedBar('pro', 'active', null)
      cleanups.push(card.cleanup)
      // Elite mensal no Pix, fundador: 297 − 28.
      const pix = await seedBar('elite', 'active', null)
      cleanups.push(pix.cleanup)
      // Starter anual no cartão sem a linha do plugin, com um cupom que não é
      // o de fundador: (97 × 10 − 5) / 12, pelo intervalo da assinatura.
      const other = await seedBar('starter', 'active', null)
      cleanups.push(other.cleanup)
      // O dia dos registros, não o da leitura: a leitura pode cair depois da
      // meia-noite de Brasília.
      const seededOn = brasiliaDay(new Date())
      await card.db
        .update(subscription)
        .set({
          provider: 'stripe',
          externalSubscriptionId: stripeId,
          monthlyDiscountReais: 280
        })
        .where(eq(subscription.barId, card.barId))
      cleanups.unshift(() =>
        card.db
          .delete(stripeSubscription)
          .where(eq(stripeSubscription.stripeSubscriptionId, stripeId))
      )
      // Duas linhas do plugin para a mesma assinatura (eventos simultâneos):
      // conta uma vez.
      await card.db.insert(stripeSubscription).values(
        [0, 1].map(() => ({
          id: crypto.randomUUID(),
          plan: 'pro',
          referenceId: card.ownerId,
          stripeSubscriptionId: stripeId,
          status: 'active',
          billingInterval: 'year'
        }))
      )
      await other.db
        .update(subscription)
        .set({
          provider: 'stripe',
          externalSubscriptionId: `sub_${crypto.randomUUID()}`,
          billingInterval: 'year',
          monthlyDiscountReais: 5
        })
        .where(eq(subscription.barId, other.barId))
      await pix.db
        .update(subscription)
        .set({
          provider: 'abacatepay',
          externalSubscriptionId: `pix_${crypto.randomUUID()}`,
          monthlyDiscountReais: 28
        })
        .where(eq(subscription.barId, pix.barId))
      const game = await card.seedGame()
      await card.db
        .insert(attendance)
        .values({ userId: card.fanId, eventId: game })
      await card.db.insert(session).values({
        id: crypto.randomUUID(),
        token: crypto.randomUUID(),
        userId: card.fanId,
        expiresAt: new Date(Date.now() + 86_400_000)
      })

      const fan = appRouter.createCaller(contextFor(card.fanId, 'fan'))
      expect(
        (await refusal(fan.houdini.numeros.overview({ days: 7 }))).code
      ).toBe('FORBIDDEN')
      expect(
        (await refusal(admin.houdini.numeros.overview({ days: 8 }))).code
      ).toBe('BAD_REQUEST')

      const after = await admin.houdini.numeros.overview({ days: 7 })
      const n = (o: typeof after, key: keyof typeof after.series) =>
        o.series[key].find((d) => d.day === seededOn)?.n ?? 0

      expect(after.series.fans).toHaveLength(7)
      expect(after.series.fans.some((d) => d.day === seededOn)).toBe(true)
      expect(after.fans.total - before.fans.total).toBe(3)
      expect(after.fans.novos - before.fans.novos).toBe(3)
      expect(after.fans.active - before.fans.active).toBe(1)
      expect(n(after, 'fans') - n(before, 'fans')).toBe(3)
      expect(n(after, 'bars') - n(before, 'bars')).toBe(3)
      expect(n(after, 'attendances') - n(before, 'attendances')).toBe(1)
      expect(after.funnel.created - before.funnel.created).toBe(3)
      expect(after.funnel.live - before.funnel.live).toBe(3)
      expect(after.funnel.published - before.funnel.published).toBe(1)
      expect(after.funnel.paying - before.funnel.paying).toBe(3)
      expect(after.revenue.card - before.revenue.card).toBe(2)
      expect(after.revenue.pix - before.revenue.pix).toBe(1)
      expect(after.revenue.annual - before.revenue.annual).toBe(2)
      // Os totais saem arredondados: a diferença fica a 1 real da conta.
      const added = (119 * 10) / 12 + 269 + (97 * 10 - 5) / 12
      expect(
        Math.abs(after.revenue.monthly - before.revenue.monthly - added)
      ).toBeLessThanOrEqual(1)
    } finally {
      for (const cleanup of cleanups)
        await cleanup().catch((error) => {
          failure ??= error
        })
    }
    if (failure) throw failure
  }
)
