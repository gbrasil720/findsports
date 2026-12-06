import { stripeClient } from '@findsports_oficial/auth/stripe-client'
import { logBillingError } from '@findsports_oficial/auth/stripe-sync'
import { db, eq, sql } from '@findsports_oficial/db'
import { crmLead } from '@findsports_oficial/db/schema/crm'
import { bar, subscription } from '@findsports_oficial/db/schema/platform'

import { env } from '@findsports_oficial/env/server'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import {
  type BillingSub,
  cashByMonth,
  chargeCents,
  receivedByMonth,
  receivedWindow
} from '../lib/crm/billing'
import { readCrmConfig } from '../lib/crm/config'
import { readPixPayments, readStripePayments } from '../lib/crm/received'
import { intervalOf, isPaying, mrrOf, payingColumns } from './houdini-numbers'

/*
 * Faturamento do Comercial (`docs/houdini-comercial.md`, Faturamento): o caixa
 * da empresa, de todos os bares que pagam (cartão e Pix), não só os ligados a
 * leads. `overview` projeta com as assinaturas de hoje; `received` lê o que
 * já entrou no Stripe e na AbacatePay, e a falha de um não derruba o outro.
 */

export const houdiniCrmBillingRouter = router({
  overview: adminProcedure.query(async () => {
    const [rows, config] = await Promise.all([
      db
        .select({
          barId: bar.id,
          barName: bar.name,
          status: subscription.status,
          paying: sql<boolean>`${isPaying}`,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAt: subscription.cancelAt,
          paidSince: subscription.paidSince,
          // O lead mais antigo ligado ao bar, para o link da ficha.
          leadId: sql<string | null>`${sql`(
            select ${crmLead.id} from ${crmLead}
            where ${crmLead.barId} = ${bar.id}
            order by ${crmLead.createdAt} limit 1
          )`}`,
          ...payingColumns
        })
        .from(subscription)
        .innerJoin(bar, eq(bar.id, subscription.barId))
        .where(
          sql`${subscription.externalSubscriptionId} IS NOT NULL AND ${subscription.status} IN ('active', 'trialing', 'past_due')`
        ),
      readCrmConfig()
    ])

    const subs: BillingSub[] = rows.map((r) => ({
      ...r,
      annual: intervalOf(r) === 'year',
      monthlyReais: mrrOf(r)
    }))
    const paying = rows.filter((r) => r.paying)
    const late = subs.filter((s) => s.status === 'past_due')
    const rate = config['crm.tax_rate']

    return {
      taxRate: rate,
      mrr: Math.round(paying.reduce((a, r) => a + mrrOf(r), 0) * 100),
      payingBars: paying.length,
      late: {
        count: late.length,
        cents: late.reduce((a, s) => a + chargeCents(s), 0)
      },
      months: cashByMonth(subs, rate)
    }
  }),

  /**
   * O realizado dos 12 meses passados e do atual. Provedor sem chave fica de
   * fora (`missing`); falha de um provedor configurado é erro da leitura
   * inteira, para a tela não mostrar meio caixa como se fosse tudo.
   */
  received: adminProcedure
    .input(z.object({ fresh: z.boolean().optional() }).optional())
    .query(async ({ input }) => {
      const fresh = input?.fresh ?? false
      const { from, to } = receivedWindow()
      const stripeOn = Boolean(env.STRIPE_SECRET_KEY)
      const pixOn = Boolean(env.ABACATE_PAY_API_KEY)
      const [stripe, pix, config] = await Promise.allSettled([
        stripeOn ? readStripePayments(stripeClient, from, to, fresh) : [],
        pixOn ? readPixPayments(from, to, fresh) : [],
        readCrmConfig()
      ])
      const failed = [
        ['stripe', stripe],
        ['abacatepay', pix],
        ['config', config]
      ] as const
      for (const [provider, result] of failed) {
        if (result.status === 'rejected') {
          logBillingError('crm_received_failed', {
            provider,
            message:
              result.reason instanceof Error
                ? result.reason.message
                : String(result.reason)
          })
        }
      }
      if (
        stripe.status === 'rejected' ||
        pix.status === 'rejected' ||
        config.status === 'rejected'
      ) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message:
            stripe.status === 'rejected'
              ? 'O Stripe não respondeu.'
              : pix.status === 'rejected'
                ? 'A AbacatePay não respondeu.'
                : 'Não foi possível ler o imposto.'
        })
      }
      const payments = [...stripe.value, ...pix.value]
      return {
        missing: [
          ...(stripeOn ? [] : ['stripe' as const]),
          ...(pixOn ? [] : ['abacatepay' as const])
        ],
        any: payments.length > 0,
        months: receivedByMonth(payments, config.value['crm.tax_rate'])
      }
    })
})
