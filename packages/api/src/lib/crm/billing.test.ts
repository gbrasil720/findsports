import { describe, expect, test } from 'bun:test'
import {
  addMonths,
  type BillingSub,
  cashByMonth,
  chargesOf,
  type Payment,
  receivedByMonth,
  receivedWindow,
  taxCents
} from './billing'

const NOW = new Date('2026-12-06T15:00:00Z')
// Meio-dia de Brasília: o dia não muda pelo fuso.
const at = (day: string) => new Date(`${day}T15:00:00Z`)

const sub = (over: Partial<BillingSub> = {}): BillingSub => ({
  barId: 'b1',
  barName: 'Bar do Zé',
  plan: 'pro',
  provider: 'stripe',
  status: 'active',
  annual: false,
  monthlyReais: 147,
  discount: null,
  currentPeriodEnd: at('2026-12-20'),
  cancelAt: null,
  paidSince: at('2026-10-20'),
  leadId: null,
  ...over
})

const days = (s: BillingSub) =>
  cashByMonth([s], 0, NOW)
    .flatMap((m) => m.charges)
    .map((c) => c.day)

describe('cobranças no caixa', () => {
  test('mensal cai todo mês, no dia do ciclo', () => {
    const months = cashByMonth([sub()], 0, NOW)
    expect(months).toHaveLength(12)
    expect(months[0]?.month).toBe('2026-12')
    expect(months[11]?.month).toBe('2027-11')
    expect(months.every((m) => m.gross === 14_700)).toBe(true)
    expect(months[1]?.charges[0]?.day).toBe('2027-01-20')
  })

  test('o mês atual só projeta de hoje em diante: o que caiu é realizado', () => {
    // Pagou no dia 2: o ciclo já virou para 2 de janeiro.
    const s = sub({ currentPeriodEnd: at('2027-01-02') })
    expect(days(s)[0]).toBe('2027-01-02')
    expect(days(s)).toHaveLength(11)
    // Cobra hoje e ainda não pagou: entra.
    expect(days(sub({ currentPeriodEnd: at('2026-12-06') }))[0]).toBe(
      '2026-12-06'
    )
  })

  test('dia 31 cai no último dia do mês curto', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonths('2027-01-31', 2)).toBe('2027-03-31')
  })

  test('anual só no mês do aniversário, pelo ano inteiro', () => {
    const s = sub({
      annual: true,
      monthlyReais: 122.5,
      currentPeriodEnd: at('2027-03-10')
    })
    const months = cashByMonth([s], 0, NOW)
    const paid = months.filter((m) => m.gross > 0)
    expect(paid.map((m) => m.month)).toEqual(['2027-03'])
    expect(paid[0]?.gross).toBe(147_000)
  })

  test('fundador: valor com desconto e a marca', () => {
    const monthly = chargesOf(
      sub({ discount: 28, monthlyReais: 119 }),
      '2026-12-01',
      '2027-01-01'
    )[0]
    expect(monthly?.founder).toBe(true)
    expect(monthly?.cents).toBe(11_900)
    const annual = chargesOf(
      sub({ annual: true, discount: 280, monthlyReais: (1470 - 280) / 12 }),
      '2026-12-01',
      '2027-01-01'
    )[0]
    expect(annual?.founder).toBe(true)
    expect(annual?.cents).toBe(119_000)
    expect(
      chargesOf(sub({ discount: 10 }), '2026-12-01', '2027-01-01')[0]?.founder
    ).toBe(false)
  })

  test('cancelamento agendado: nada no fim do período nem depois', () => {
    const s = sub({ cancelAt: at('2027-02-20') })
    expect(days(s)).toEqual(['2026-12-20', '2027-01-20'])
  })

  test('teste com cartão entra a partir do fim do teste, sem a anterior', () => {
    const s = sub({
      status: 'trialing',
      currentPeriodEnd: at('2027-05-15'),
      paidSince: null
    })
    expect(days(s)[0]).toBe('2027-05-15')
    expect(days(s)).toHaveLength(7)
  })

  test('atrasada e encerrada ficam fora', () => {
    expect(days(sub({ status: 'past_due' }))).toEqual([])
    expect(days(sub({ status: 'cancelled' }))).toEqual([])
    expect(days(sub({ currentPeriodEnd: null }))).toEqual([])
  })

  test('imposto arredondado em centavos, líquido é o resto', () => {
    expect(taxCents(14_700, 6)).toBe(882)
    expect(taxCents(11_900, 8.5)).toBe(1012) // 1011,5
    expect(taxCents(333, 6.15)).toBe(20) // 20,4795
    expect(taxCents(14_700, 0)).toBe(0)
    const [dec] = cashByMonth([sub()], 8.5, NOW)
    expect(dec).toMatchObject({ gross: 14_700, tax: 1250, net: 13_450 })
  })
})

const pay = (day: string, cents: number, over: Partial<Payment> = {}) => ({
  id: `in_${day}_${cents}`,
  barId: 'b1',
  barName: 'Bar do Zé',
  pix: false,
  day,
  cents,
  url: null,
  ...over
})

describe('realizado por mês', () => {
  test('janela: do dia 1º de 12 meses atrás até hoje', () => {
    expect(receivedWindow(NOW)).toEqual({
      from: '2025-12-01',
      to: '2026-12-06'
    })
    // 01:00 UTC do dia 1º ainda é o dia 31 em Brasília.
    expect(receivedWindow(new Date('2027-01-01T01:00:00Z')).to).toBe(
      '2026-12-31'
    )
  })

  test('12 meses passados e o atual, cada pagamento no seu mês', () => {
    const months = receivedByMonth(
      [
        pay('2026-11-20', 14_700),
        pay('2026-12-02', 11_900, { pix: true }),
        pay('2026-12-02', 14_700),
        pay('2025-11-30', 9_900) // fora da janela
      ],
      0,
      NOW
    )
    expect(months).toHaveLength(13)
    expect(months[0]?.month).toBe('2025-12')
    expect(months[12]?.month).toBe('2026-12')
    expect(months[11]).toMatchObject({ month: '2026-11', gross: 14_700 })
    expect(months[12]?.gross).toBe(26_600)
    // Mesmo dia: o maior primeiro.
    expect(months[12]?.payments.map((p) => p.cents)).toEqual([14_700, 11_900])
    expect(months.reduce((a, m) => a + m.gross, 0)).toBe(41_300)
  })

  test('estorno desconta no mês em que saiu, e o imposto vale igual', () => {
    const months = receivedByMonth(
      [pay('2026-11-20', 14_700), pay('2026-11-25', -4_700)],
      8.5,
      NOW
    )
    expect(months[11]).toMatchObject({ gross: 10_000, tax: 850, net: 9_150 })
    expect(months[12]?.gross).toBe(0)
  })
})
