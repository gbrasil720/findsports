import {
  ANNUAL_MONTHS,
  FOUNDER_DISCOUNT_REAIS,
  paysWith
} from '@findsports_oficial/auth/stripe-plan'
import { brasiliaDay } from '@findsports_oficial/db/event-window'

/*
 * Faturamento do Comercial (`docs/houdini-comercial.md`, Faturamento): o
 * caixa que as assinaturas de hoje devem trazer de hoje até o fim do 11º mês
 * seguinte, em regime de caixa (a cobrança entra no mês de Brasília em que
 * cai), e o que já entrou (`receivedByMonth`), lido do Stripe e da
 * AbacatePay. Sem banco: o router lê as linhas e passa o valor mensal já
 * contado por `mrrOf`.
 */

export type BillingSub = {
  barId: string
  barName: string
  plan: 'starter' | 'pro' | 'elite'
  provider: 'stripe' | 'abacatepay' | 'app_store' | null
  /** `active` paga; `trialing` é teste com cartão; `past_due` atrasou. */
  status: string
  annual: boolean
  /** O que paga por mês (`mrrOf`): no anual, o ano em 12. */
  monthlyReais: number
  discount: number | null
  /** A próxima cobrança: fim do ciclo pago, ou do teste. */
  currentPeriodEnd: Date | null
  cancelAt: Date | null
  paidSince: Date | null
  leadId: string | null
}

export type Charge = {
  barId: string
  barName: string
  plan: BillingSub['plan']
  annual: boolean
  /** "cartão", "Pix" ou "App Store" (`paysWith`). Na App Store, `cents` é o bruto, antes da comissão da Apple. */
  via: string
  founder: boolean
  /** "AAAA-MM-DD" de Brasília. */
  day: string
  cents: number
  paidSince: string | null
  leadId: string | null
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "AAAA-MM" de um dia ou mês. */
export const monthOf = (day: string) => day.slice(0, 7)

/** O mês `month` ("AAAA-MM") mais `n` meses. */
export function addMonthsToMonth(month: string, n: number) {
  const total =
    Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`
}

/** O dia `day` mais `n` meses, no último dia do mês quando ele não tem o dia. */
export function addMonths(day: string, n: number) {
  const month = addMonthsToMonth(monthOf(day), n)
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${month}-${pad(Math.min(Number(day.slice(8, 10)), last))}`
}

/** O que a cobrança leva de fato, em centavos: o mês, ou o ano inteiro. */
export const chargeCents = (sub: Pick<BillingSub, 'monthlyReais' | 'annual'>) =>
  Math.round(sub.monthlyReais * (sub.annual ? 12 : 1) * 100)

/** Desconto de fundador da fatura: R$ 28 no mensal, R$ 280 no anual. */
export const isFounder = (sub: Pick<BillingSub, 'discount' | 'annual'>) =>
  sub.discount === FOUNDER_DISCOUNT_REAIS * (sub.annual ? ANNUAL_MONTHS : 1)

/**
 * As cobranças de uma assinatura com dia em `[from, to)` (dias de Brasília).
 * Partem do fim do ciclo (a próxima cobrança), de mês em mês ou de ano em
 * ano. O que já foi cobrado não entra: é o realizado, lido do provedor. Nada
 * no dia do cancelamento agendado ou depois. Teste com cartão só a partir do
 * fim dele; atrasada fica fora.
 */
export function chargesOf(sub: BillingSub, from: string, to: string): Charge[] {
  if (!sub.currentPeriodEnd) return []
  if (sub.status !== 'active' && sub.status !== 'trialing') return []
  const anchor = brasiliaDay(sub.currentPeriodEnd)
  const step = sub.annual ? 12 : 1
  const cancel = sub.cancelAt ? brasiliaDay(sub.cancelAt) : null
  const base = {
    barId: sub.barId,
    barName: sub.barName,
    plan: sub.plan,
    annual: sub.annual,
    via: paysWith(sub.provider),
    founder: isFounder(sub),
    cents: chargeCents(sub),
    paidSince: sub.paidSince ? brasiliaDay(sub.paidSince) : null,
    leadId: sub.leadId
  }
  const out: Charge[] = []
  for (let k = 0; ; k++) {
    const day = addMonths(anchor, k * step)
    if (day >= to || (cancel !== null && day >= cancel)) break
    if (day >= from) out.push({ ...base, day })
  }
  return out
}

/** Imposto em centavos: bruto × taxa (%, até 2 casas), arredondado. */
export const taxCents = (grossCents: number, rate: number) =>
  Math.round((grossCents * Math.round(rate * 100)) / 10_000)

/**
 * A projeção do mês atual de Brasília e dos 11 seguintes, com bruto, imposto
 * e líquido. O mês atual só de hoje em diante: o que caiu antes é o
 * realizado, e somar os dois contaria a mesma cobrança duas vezes.
 */
export function cashByMonth(
  subs: BillingSub[],
  rate: number,
  now = new Date()
) {
  const today = brasiliaDay(now)
  const first = monthOf(today)
  const months = Array.from({ length: 12 }, (_, i) =>
    addMonthsToMonth(first, i)
  )
  const from = today
  const to = `${addMonthsToMonth(first, 12)}-01`
  const charges = subs
    .flatMap((s) => chargesOf(s, from, to))
    .sort((a, b) => a.day.localeCompare(b.day) || b.cents - a.cents)
  return months.map((month) => {
    const list = charges.filter((c) => monthOf(c.day) === month)
    const gross = list.reduce((a, c) => a + c.cents, 0)
    const tax = taxCents(gross, rate)
    return { month, gross, tax, net: gross - tax, charges: list }
  })
}

/** Um pagamento que entrou de fato, no Stripe (fatura) ou na AbacatePay. */
export type Payment = {
  id: string
  /** Nulo quando a cobrança não liga a nenhum bar da Onside. */
  barId: string | null
  barName: string | null
  pix: boolean
  /** "AAAA-MM-DD" de Brasília do pagamento. */
  day: string
  /** Já sem o reembolso; negativo é um estorno que saiu neste dia. */
  cents: number
  /** A fatura no painel do Stripe. */
  url: string | null
}

/** Os dias de Brasília que o realizado lê: o 1º de 12 meses atrás até hoje. */
export function receivedWindow(now = new Date()) {
  const today = brasiliaDay(now)
  return { from: `${addMonthsToMonth(monthOf(today), -12)}-01`, to: today }
}

/** Os 12 meses passados e o atual, com o que entrou em cada um. */
export function receivedByMonth(
  payments: Payment[],
  rate: number,
  now = new Date()
) {
  const current = monthOf(brasiliaDay(now))
  return Array.from({ length: 13 }, (_, i) => {
    const month = addMonthsToMonth(current, i - 12)
    const list = payments
      .filter((p) => monthOf(p.day) === month)
      .sort((a, b) => a.day.localeCompare(b.day) || b.cents - a.cents)
    const gross = list.reduce((a, p) => a + p.cents, 0)
    const tax = taxCents(gross, rate)
    return { month, gross, tax, net: gross - tax, payments: list }
  })
}
