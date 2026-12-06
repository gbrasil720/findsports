import {
  AbacatePayError,
  type AbacateStatementItem,
  getSubscriptionCheckout,
  listBankStatement
} from '@findsports_oficial/auth/abacatepay'
import { parsePixExternalId } from '@findsports_oficial/auth/pix-sync'
import type { stripeClient } from '@findsports_oficial/auth/stripe-client'
import { db, eq, inArray } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { user } from '@findsports_oficial/db/schema/auth'
import { bar, subscription } from '@findsports_oficial/db/schema/platform'
import { env } from '@findsports_oficial/env/server'

import type { Payment } from './billing'

/*
 * O faturamento realizado do Comercial (`docs/houdini-comercial.md`,
 * Faturamento), lido na hora do Stripe (faturas pagas) e da AbacatePay (o
 * extrato), sem tabela. Cada leitura fica 5 min neste isolate; `fresh` pula.
 */

type StripeReader = Pick<typeof stripeClient, 'invoices'>
type StripeInvoice = Awaited<
  ReturnType<StripeReader['invoices']['list']>
>['data'][number]

const TTL_MS = 5 * 60_000
// Fatura paga depois de emitida (cartão recusado e cobrado de novo): a busca
// pela emissão começa antes da janela, e o filtro é pelo dia do pagamento.
const LATE_PAYMENT_DAYS = 45
// Como as outras leituras do Stripe no painel: a tela não espera mais que isso.
const REQUEST = { timeout: 8000, maxNetworkRetries: 0 }
// ponytail: teto de faturas por leitura; com mais de mil num ano, guardar em tabela.
const MAX_INVOICES = 1000

const cache = new Map<string, { at: number; value: Payment[] }>()
// O checkout de uma assinatura não muda de bar: um isolate busca uma vez.
const checkoutBar = new Map<string, string | null>()

async function cached(
  key: string,
  fresh: boolean,
  read: () => Promise<Payment[]>
) {
  const hit = cache.get(key)
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value
  const value = await read()
  cache.set(key, { at: Date.now(), value })
  return value
}

const idOf = (ref: string | { id: string } | null | undefined) =>
  typeof ref === 'string' ? ref : (ref?.id ?? null)

/** O que a fatura deixou na conta: o pago menos o crédito dado depois. */
export function invoiceCents(
  invoice: Pick<
    StripeInvoice,
    'amount_paid' | 'post_payment_credit_notes_amount'
  >
) {
  return invoice.amount_paid - (invoice.post_payment_credit_notes_amount ?? 0)
}

/** O dia de Brasília em que a fatura foi paga (a emissão, se faltar). */
export function invoicePaidDay(
  invoice: Pick<StripeInvoice, 'created' | 'status_transitions'>
) {
  const at = invoice.status_transitions?.paid_at ?? invoice.created
  return brasiliaDay(new Date(at * 1000))
}

/**
 * O que um lançamento do extrato trouxe: entrada menos estorno, sem a taxa
 * da AbacatePay (o caixa bruto, como o `amount_paid` do Stripe).
 */
export function statementCents(item: Pick<AbacateStatementItem, 'movements'>) {
  return item.movements.reduce((sum, m) => {
    if (m.category === 'transaction' && m.balanceEffect === 'credit') {
      return sum + m.amount
    }
    if (
      (m.category === 'refund' || m.category === 'reversal') &&
      m.balanceEffect === 'debit'
    ) {
      return sum - m.amount
    }
    return sum
  }, 0)
}

const stripeDashboard = () =>
  `https://dashboard.stripe.com/${/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? '') ? '' : 'test/'}invoices/`

/**
 * Faturas pagas no Stripe com o dia do pagamento em `[from, to]`. Liga ao
 * bar pela assinatura (`subscription.external_subscription_id`) ou, se ela
 * já não é a do bar, pelo cliente (`user.stripe_customer_id`), como o
 * `findBarOf` do `stripe-sync.ts`.
 */
export function readStripePayments(
  client: StripeReader,
  from: string,
  to: string,
  fresh = false
) {
  return cached(`stripe:${from}:${to}`, fresh, async () => {
    const gte =
      Date.parse(`${from}T03:00:00Z`) / 1000 - LATE_PAYMENT_DAYS * 86_400
    const invoices = await client.invoices
      .list(
        { status: 'paid', created: { gte: Math.floor(gte) }, limit: 100 },
        REQUEST
      )
      .autoPagingToArray({ limit: MAX_INVOICES })
    const paid = invoices
      .map((invoice) => ({
        invoice,
        day: invoicePaidDay(invoice),
        cents: invoiceCents(invoice)
      }))
      .filter((p) => p.day >= from && p.day <= to && p.cents !== 0)

    const subIds = [
      ...new Set(
        paid.flatMap(({ invoice }) => {
          const id = idOf(invoice.parent?.subscription_details?.subscription)
          return id ? [id] : []
        })
      )
    ]
    const customerIds = [
      ...new Set(
        paid.flatMap(({ invoice }) => {
          const id = idOf(invoice.customer)
          return id ? [id] : []
        })
      )
    ]
    const [bySub, byCustomer] = await Promise.all([
      subIds.length
        ? db
            .select({
              key: subscription.externalSubscriptionId,
              barId: bar.id,
              barName: bar.name
            })
            .from(subscription)
            .innerJoin(bar, eq(bar.id, subscription.barId))
            .where(inArray(subscription.externalSubscriptionId, subIds))
        : [],
      customerIds.length
        ? db
            .select({
              key: user.stripeCustomerId,
              barId: bar.id,
              barName: bar.name
            })
            .from(user)
            .innerJoin(bar, eq(bar.userId, user.id))
            .where(inArray(user.stripeCustomerId, customerIds))
        : []
    ])
    const subBar = new Map(bySub.map((r) => [r.key, r]))
    const customerBar = new Map(byCustomer.map((r) => [r.key, r]))
    const base = stripeDashboard()

    return paid.map(({ invoice, day, cents }): Payment => {
      const found =
        subBar.get(
          idOf(invoice.parent?.subscription_details?.subscription) ?? ''
        ) ?? customerBar.get(idOf(invoice.customer) ?? '')
      return {
        id: invoice.id ?? '',
        barId: found?.barId ?? null,
        barName: found?.barName ?? null,
        pix: false,
        day,
        cents,
        url: invoice.id ? `${base}${invoice.id}` : null
      }
    })
  })
}

/** O bar do checkout da assinatura Pix, pelo `externalId` (`pixExternalId`). */
async function barOfCheckout(checkoutId: string) {
  if (checkoutBar.has(checkoutId)) return checkoutBar.get(checkoutId) ?? null
  const barId = await getSubscriptionCheckout(checkoutId).then(
    (checkout) => parsePixExternalId(checkout.externalId)?.barId ?? null,
    (error) => {
      // Checkout que não é de assinatura (ou de outra conta): sem bar.
      if (error instanceof AbacatePayError && error.status === 404) return null
      throw error
    }
  )
  checkoutBar.set(checkoutId, barId)
  return barId
}

/**
 * Os pagamentos do extrato da AbacatePay com dia em `[from, to]`. Liga ao bar
 * pelo checkout da assinatura (o `externalId` que o app gravou, como o
 * `trustedPixRef` do `pix-sync.ts`). Saque, taxa e lançamento sem checkout
 * não são faturamento.
 */
export function readPixPayments(from: string, to: string, fresh = false) {
  return cached(`pix:${from}:${to}`, fresh, async () => {
    const items = (await listBankStatement(from, to))
      .map((item) => ({ item, cents: statementCents(item) }))
      .filter(({ item, cents }) => item.checkoutId && cents !== 0)
    const barIds = new Map<string, string | null>()
    for (const { item } of items) {
      const id = item.checkoutId as string
      if (!barIds.has(id)) barIds.set(id, await barOfCheckout(id))
    }
    const known = [...new Set(barIds.values())].filter(
      (id): id is string => id !== null
    )
    const names = new Map(
      (known.length
        ? await db
            .select({ id: bar.id, name: bar.name })
            .from(bar)
            .where(inArray(bar.id, known))
        : []
      ).map((r) => [r.id, r.name])
    )
    return items.map(({ item, cents }): Payment => {
      const barId = barIds.get(item.checkoutId as string) ?? null
      const barName = barId ? (names.get(barId) ?? null) : null
      return {
        id: item.id,
        barId: barName ? barId : null,
        barName,
        pix: true,
        day: brasiliaDay(new Date(item.createdAt)),
        cents,
        url: null
      }
    })
  })
}
