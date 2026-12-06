import { describe, expect, it } from 'bun:test'
import { buildIcs, icsFold, icsText, icsUtc } from './ics'

describe('feed ICS do Comercial', () => {
  it('escreve o instante em UTC com Z', () => {
    expect(icsUtc(new Date('2026-12-06T17:30:05.123Z'))).toBe(
      '20261206T173005Z'
    )
  })

  it('escapa barra, vírgula, ponto e vírgula e quebra de linha', () => {
    expect(icsText('a\\b, c; d\r\ne\nf')).toBe('a\\\\b\\, c\\; d\\ne\\nf')
  })

  it('dobra em 75 octetos sem partir acento', () => {
    const line = `SUMMARY:${'ção'.repeat(40)}`
    const folded = icsFold(line)
    const parts = folded.split('\r\n')
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75)
    }
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true)
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line)
    expect(icsFold('SUMMARY:curto')).toBe('SUMMARY:curto')
  })

  it('monta o calendário com nome, UID e fim de linha CRLF', () => {
    const ics = buildIcs(
      [
        {
          uid: 'event-1@onside.sh',
          title: 'Reunião, Bar do Zé',
          location: 'Rua A; 10',
          start: new Date('2026-12-07T13:00:00Z'),
          end: new Date('2026-12-07T14:00:00Z')
        }
      ],
      new Date('2026-12-06T12:00:00Z')
    )
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('X-WR-CALNAME:Onside Comercial\r\n')
    expect(ics).toContain('UID:event-1@onside.sh\r\n')
    expect(ics).toContain('DTSTART:20261207T130000Z\r\n')
    expect(ics).toContain('DTEND:20261207T140000Z\r\n')
    expect(ics).toContain('SUMMARY:Reunião\\, Bar do Zé\r\n')
    expect(ics).toContain('LOCATION:Rua A\\; 10\r\n')
    expect(ics).not.toContain('DESCRIPTION')
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('tarefa só data vira dia inteiro, no dia de Brasília', () => {
    const ics = buildIcs([
      {
        uid: 'task-1@onside.sh',
        title: 'Tarefa: passar no bar',
        // Início do dia 31/12 em Brasília (03:00 UTC).
        start: new Date('2026-12-31T03:00:00Z'),
        end: new Date('2026-12-31T03:30:00Z'),
        allDay: true
      }
    ])
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\n')
    expect(ics).toContain('DTEND;VALUE=DATE:20270101\r\n')
    expect(ics).not.toContain('DTSTART:')
  })
})
