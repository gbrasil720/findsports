import { brasiliaDay } from '@findsports_oficial/db/event-window'

/**
 * O feed da agenda do Comercial em iCalendar (RFC 5545), para assinar no
 * Google Agenda por URL. Puro: quem lê o banco é `agenda-feed.ts`.
 */

export type IcsItem = {
  /** Estável entre leituras: o Google troca o evento pelo mesmo UID. */
  uid: string
  title: string
  description?: string | null
  location?: string | null
  start: Date
  end: Date
  /** Só data: o dia de Brasília de `start`, sem hora (`end` é ignorado). */
  allDay?: boolean
}

/** `20261207`: o dia de Brasília, para `VALUE=DATE`. */
const icsDate = (date: Date, plus = 0) =>
  brasiliaDay(date, plus).replace(/-/g, '')

/** `20261206T150000Z`: sempre em UTC, sem fuso para o cliente adivinhar. */
export function icsUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

/** Barra, vírgula e ponto e vírgula escapados; quebra de linha vira `\n`. */
export function icsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

const encoder = new TextEncoder()

/**
 * Linha com mais de 75 octetos continua na seguinte, que começa com espaço.
 * Conta bytes de UTF-8 e não parte um caractere no meio.
 */
export function icsFold(line: string): string {
  const parts: string[] = []
  let current = ''
  let size = 0
  for (const char of line) {
    const bytes = encoder.encode(char).length
    // A continuação já gasta um octeto com o espaço.
    const limit = parts.length ? 74 : 75
    if (size + bytes > limit) {
      parts.push(current)
      current = ''
      size = 0
    }
    current += char
    size += bytes
  }
  parts.push(current)
  return parts.join('\r\n ')
}

export function buildIcs(items: IcsItem[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Onside//Comercial//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Onside Comercial',
    'X-WR-TIMEZONE:America/Sao_Paulo'
  ]
  const stamp = icsUtc(now)
  for (const item of items) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.uid}`,
      `DTSTAMP:${stamp}`,
      ...(item.allDay
        ? [
            `DTSTART;VALUE=DATE:${icsDate(item.start)}`,
            // O fim de um dia inteiro é o dia seguinte, exclusivo.
            `DTEND;VALUE=DATE:${icsDate(item.start, 1)}`
          ]
        : [`DTSTART:${icsUtc(item.start)}`, `DTEND:${icsUtc(item.end)}`]),
      `SUMMARY:${icsText(item.title)}`
    )
    if (item.description) lines.push(`DESCRIPTION:${icsText(item.description)}`)
    if (item.location) lines.push(`LOCATION:${icsText(item.location)}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(icsFold).join('\r\n')}\r\n`
}
