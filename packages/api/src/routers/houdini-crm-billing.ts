import { db, eq, sql } from '@findsports_oficial/db'
import { crmLead } from '@findsports_oficial/db/schema/crm'
import { bar, subscription } from '@findsports_oficial/db/schema/platform'

import { adminProcedure, router } from '../index'
import { type BillingSub, cashByMonth, chargeCents } from '../lib/crm/billing'
import { readCrmConfig } from '../lib/crm/config'
import { intervalOf, isPaying, mrrOf, payingColumns } from './houdini-numbers'

/*
 * Faturamento do Comercial (`docs/houdini-comercial.md`, Faturamento): o caixa
 * da empresa, de todos os bares que pagam (cartão e Pix), não só os ligados a
 * leads. Projeção com as assinaturas de hoje: não há fatura guardada.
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
  })
})
