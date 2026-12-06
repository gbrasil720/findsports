import { describe, expect, it } from 'bun:test'

import {
  dueFromParts,
  dueLabel,
  dueParts,
  groupTasks,
  mailtoLink,
  taskGroup,
  waLink
} from './tasks'

// Domingo, 6/12/2026, 22:30 em Brasília (01:30 UTC do dia 7).
const now = new Date('2026-12-07T01:30:00Z')
const task = (
  dueAt: string | null,
  doneAt: string | null = null,
  dueAllDay = false
) => ({ dueAt, doneAt, dueAllDay })
const allDay = (day: string) => task(dueFromParts(day, ''), null, true)

describe('grupos das tarefas', () => {
  it('o dia é o de Brasília, não o do UTC', () => {
    // Só data do dia 6: hoje até o fim do dia.
    expect(taskGroup(allDay('2026-12-06'), now)).toBe('today')
    // Meia-noite de verdade do dia 6, com hora: já passou.
    expect(taskGroup(task(dueFromParts('2026-12-06', '')), now)).toBe(
      'overdue'
    )
    // 23:00 do dia 6 em Brasília: hoje, ainda não passou.
    expect(taskGroup(task(dueFromParts('2026-12-06', '23:00')), now)).toBe(
      'today'
    )
    // 21:00 do dia 6 já passou: atrasada.
    expect(taskGroup(task(dueFromParts('2026-12-06', '21:00')), now)).toBe(
      'overdue'
    )
    // Dia 7 no UTC já começou, em Brasília é amanhã.
    expect(taskGroup(allDay('2026-12-07'), now)).toBe('upcoming')
    expect(taskGroup(allDay('2026-12-05'), now)).toBe('overdue')
    expect(taskGroup(task(null), now)).toBe('none')
    expect(taskGroup(task(null, '2026-12-06T10:00:00Z'), now)).toBe('done')
  })

  it('ordem fixa, só grupos com tarefa, feitas da mais recente', () => {
    const groups = groupTasks(
      [
        allDay('2026-12-09'),
        task(null, '2026-12-01T10:00:00Z'),
        allDay('2026-12-01'),
        task(null, '2026-12-05T10:00:00Z')
      ],
      now
    )
    expect(groups.map((g) => g.group)).toEqual(['overdue', 'upcoming', 'done'])
    expect(groups[2]?.tasks.map((t) => t.doneAt)).toEqual([
      '2026-12-05T10:00:00Z',
      '2026-12-01T10:00:00Z'
    ])
  })
})

describe('vencimento', () => {
  it('ida e volta em Brasília', () => {
    const iso = dueFromParts('2026-12-08', '14:30')
    expect(iso).toBe('2026-12-08T17:30:00.000Z')
    expect(dueParts(iso)).toEqual({ day: '2026-12-08', time: '14:30' })
    expect(dueParts(dueFromParts('2026-12-08', ''), true)).toEqual({
      day: '2026-12-08',
      time: ''
    })
    // Meia-noite com hora não é "só data".
    expect(dueParts(dueFromParts('2026-12-08', ''))).toEqual({
      day: '2026-12-08',
      time: '00:00'
    })
    expect(dueFromParts('', '10:00')).toBeNull()
  })

  it('rótulo curto', () => {
    expect(
      dueLabel(dueFromParts('2026-12-06', '23:00') as string, false, now)
    ).toBe('hoje 23:00')
    expect(dueLabel(dueFromParts('2026-12-07', '') as string, true, now)).toBe(
      'amanhã'
    )
    expect(
      dueLabel(dueFromParts('2026-12-24', '09:00') as string, false, now)
    ).toBe('24/12 09:00')
  })
})

describe('contato', () => {
  it('WhatsApp com 55 uma vez só, e-mail com assunto e corpo', () => {
    expect(waLink('(11) 98765-4321')).toBe('https://wa.me/5511987654321')
    expect(waLink('+55 11 98765-4321')).toBe('https://wa.me/5511987654321')
    expect(waLink(null)).toBeNull()
    expect(waLink('11 98765-4321', 'Oi, Zé & cia?')).toBe(
      'https://wa.me/5511987654321?text=Oi%2C%20Z%C3%A9%20%26%20cia%3F'
    )
    expect(waLink('11 98765-4321', '')).toBe('https://wa.me/5511987654321')
    expect(mailtoLink('a@b.co', 'Oi, Zé', 'linha 1\nlinha 2')).toBe(
      'mailto:a@b.co?subject=Oi%2C%20Z%C3%A9&body=linha%201%0Alinha%202'
    )
    expect(mailtoLink(null, 'x', 'y')).toBeNull()
  })
})
