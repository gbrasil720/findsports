import { describe, expect, it } from 'bun:test'
import {
  fold,
  fromLocalInput,
  lanes,
  minutesOf,
  periodOf,
  stepCursor,
  toLocalInput
} from './agenda'

describe('contas da Agenda', () => {
  it('semana começa no domingo, no relógio de Brasília', () => {
    const week = periodOf('week', '2026-12-09')
    expect(week.days[0]).toBe('2026-12-06')
    expect(week.days).toHaveLength(7)
    expect(week.title).toBe('Semana de 6 de dez.')
    expect(week.from.toISOString()).toBe('2026-12-06T03:00:00.000Z')
    expect(week.to.toISOString()).toBe('2026-12-13T03:00:00.000Z')
  })

  it('mês completa as semanas; lista fica só no mês', () => {
    const month = periodOf('month', '2026-12-20')
    expect(month.title).toBe('Dezembro de 2026')
    expect(month.days[0]).toBe('2026-11-29')
    expect(month.days.at(-1)).toBe('2027-01-02')
    const list = periodOf('list', '2026-12-20')
    expect(list.days[0]).toBe('2026-12-01')
    expect(list.days.at(-1)).toBe('2026-12-31')
    expect(periodOf('day', '2026-12-06').title).toBe('Domingo, 6 de dez.')
  })

  it('anterior e próximo por visão', () => {
    expect(stepCursor('month', '2026-12-31', 1)).toBe('2027-01-01')
    expect(stepCursor('week', '2026-12-06', -1)).toBe('2026-11-29')
    expect(stepCursor('day', '2026-12-31', 1)).toBe('2027-01-01')
  })

  it('campo de data e hora lido em Brasília, ida e volta', () => {
    const at = fromLocalInput('2026-12-06T14:30')
    expect(at?.toISOString()).toBe('2026-12-06T17:30:00.000Z')
    expect(toLocalInput(at as Date)).toBe('2026-12-06T14:30')
    expect(minutesOf(new Date('2026-12-07T01:15:00Z'))).toBe(22 * 60 + 15)
    expect(fromLocalInput('')).toBeNull()
  })

  it('busca sem acento e faixas lado a lado', () => {
    expect(fold('Reunião ÀS')).toBe('reuniao as')
    const placed = lanes([
      { start: 0, end: 60 },
      { start: 30, end: 90 },
      { start: 60, end: 120 },
      { start: 300, end: 360 }
    ])
    expect(placed.map((p) => [p.lane, p.total])).toEqual([
      [0, 2],
      [1, 2],
      [0, 2],
      [0, 1]
    ])
  })

  it('grupo com faixas demais vira "+N" na última', () => {
    const eight = Array.from({ length: 8 }, () => ({ start: 900, end: 960 }))
    const placed = lanes([...eight, { start: 1000, end: 1030 }], 3)
    expect(placed.map((p) => [p.lane, p.total])).toEqual([
      [0, 3],
      [1, 3],
      [0, 1]
    ])
    expect(placed.overflow).toEqual([
      { n: 6, start: 900, end: 960, lane: 2, total: 3 }
    ])
  })
})
