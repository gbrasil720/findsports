import { describe, expect, test } from 'bun:test'
import { invoiceCents, invoicePaidDay, statementCents } from './received'

const unix = (iso: string) => Date.parse(iso) / 1000

describe('o que entrou de cada provedor', () => {
  test('Stripe: pago menos a nota de crédito depois do pagamento', () => {
    expect(
      invoiceCents({ amount_paid: 14_700, post_payment_credit_notes_amount: 0 })
    ).toBe(14_700)
    expect(
      invoiceCents({
        amount_paid: 14_700,
        post_payment_credit_notes_amount: 14_700
      })
    ).toBe(0)
  })

  test('Stripe: mês pelo dia de Brasília do pagamento, não da emissão', () => {
    const transitions = (paidAt: number | null) =>
      ({ paid_at: paidAt }) as Parameters<
        typeof invoicePaidDay
      >[0]['status_transitions']
    expect(
      invoicePaidDay({
        created: unix('2026-11-28T15:00:00Z'),
        // 01:30 UTC do dia 1º: ainda 30 de novembro em Brasília.
        status_transitions: transitions(unix('2026-12-01T01:30:00Z'))
      })
    ).toBe('2026-11-30')
    expect(
      invoicePaidDay({
        created: unix('2026-11-28T15:00:00Z'),
        status_transitions: transitions(null)
      })
    ).toBe('2026-11-28')
  })

  test('AbacatePay: entrada menos estorno, sem a taxa', () => {
    expect(
      statementCents({
        movements: [
          { amount: 11_900, category: 'transaction', balanceEffect: 'credit' },
          { amount: 80, category: 'fee', balanceEffect: 'debit' }
        ]
      })
    ).toBe(11_900)
    expect(
      statementCents({
        movements: [
          { amount: 11_900, category: 'refund', balanceEffect: 'debit' }
        ]
      })
    ).toBe(-11_900)
    expect(
      statementCents({
        movements: [
          { amount: 50_000, category: 'withdrawal', balanceEffect: 'debit' }
        ]
      })
    ).toBe(0)
  })
})
