import { describe, expect, test } from 'bun:test'
import {
  isoWeek,
  monthRange,
  paidSince,
  panelHeader,
  perWeek,
  progress,
  quarterOf,
  weekStart,
  weeksOfMonth
} from './panel'

describe('períodos de Brasília', () => {
  test('semana começa na segunda', () => {
    expect(weekStart('2026-12-06')).toBe('2026-11-30')
    expect(weekStart('2026-11-30')).toBe('2026-11-30')
    expect(weekStart('2027-01-01')).toBe('2026-12-28')
  })

  test('número da semana ISO', () => {
    expect(isoWeek('2026-12-06')).toBe(49)
    expect(isoWeek('2026-01-01')).toBe(1)
    // 1/1/2027 é sexta: ainda é a semana 53 de 2026.
    expect(isoWeek('2027-01-01')).toBe(53)
    expect(isoWeek('2027-01-04')).toBe(1)
  })

  test('trimestre e mês', () => {
    expect(quarterOf('2026-12-06')).toBe(4)
    expect(quarterOf('2026-03-31')).toBe(1)
    expect(monthRange(2026, 12)).toEqual({
      start: '2026-12-01',
      end: '2027-01-01'
    })
    expect(monthRange(2026, 2)).toEqual({
      start: '2026-02-01',
      end: '2026-03-01'
    })
  })

  test('semanas do mês e soma por semana', () => {
    const weeks = weeksOfMonth(2026, 12)
    expect(weeks).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28'
    ])
    expect(
      perWeek(weeks, [
        { day: '2026-12-01', n: 2 },
        { day: '2026-12-06', n: 3 },
        { day: '2026-12-07', n: 1 },
        { day: '2027-02-01', n: 9 }
      ]).map((w) => w.n)
    ).toEqual([5, 1, 0, 0, 0])
  })

  test('cabeçalho no relógio de Brasília', () => {
    // 02:00 UTC de 7/12 ainda é 6/12 em Brasília.
    expect(panelHeader(new Date('2026-12-07T02:00:00Z'))).toBe(
      'T4 · SEMANA 49 · DOMINGO, 6 DE DEZ'
    )
    expect(panelHeader(new Date('2026-12-07T15:00:00Z'))).toBe(
      'T4 · SEMANA 50 · SEGUNDA, 7 DE DEZ'
    )
  })
})

test('progresso contra a meta', () => {
  expect(progress(25, 50)).toBe(50)
  expect(progress(3, 0)).toBeNull()
  expect(progress(120, 100)).toBe(120)
})

describe('quando a assinatura começou a pagar', () => {
  const createdAt = new Date('2026-08-01T12:00:00Z')
  const trialEnd = new Date('2026-10-30T12:00:00Z')

  test('pagou no fim do teste e renovou: fica no fim do teste', () => {
    expect(
      paidSince({
        createdAt,
        currentPeriodEnd: new Date('2027-01-30T12:00:00Z'),
        interval: 'month'
      })
    ).toEqual(trialEnd)
  })

  test('contratou antes do fim do teste: começo do ciclo', () => {
    expect(
      paidSince({
        createdAt,
        currentPeriodEnd: new Date('2026-09-20T12:00:00Z'),
        interval: 'month'
      })
    ).toEqual(new Date('2026-08-20T12:00:00Z'))
    expect(
      paidSince({
        createdAt,
        currentPeriodEnd: new Date('2027-09-01T12:00:00Z'),
        interval: 'year'
      })
    ).toEqual(new Date('2026-09-01T12:00:00Z'))
  })

  test('sem fim de período: fim do teste', () => {
    expect(
      paidSince({ createdAt, currentPeriodEnd: null, interval: 'month' })
    ).toEqual(trialEnd)
  })
})
