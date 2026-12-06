import {
  BRASILIA_TIME_ZONE,
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'

/**
 * As contas da Agenda do Comercial, no calendário de Brasília. O dia é a
 * string "2026-12-06" de `brasiliaDay`; o instante sai de `brasiliaDayStart`
 * mais os minutos do dia. Semana começa no domingo.
 */

export type AgendaView = 'month' | 'week' | 'day' | 'list'

const TZ = BRASILIA_TIME_ZONE
const MINUTE = 60_000

/** Meio-dia de Brasília do dia: nunca cai no dia vizinho. */
const noon = (day: string) => new Date(`${day}T15:00:00Z`)

export const shiftDay = (day: string, n: number) => brasiliaDay(noon(day), n)

/** 0 = domingo. */
export const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay()

const weekStart = (day: string) => shiftDay(day, -weekday(day))
const monthStart = (day: string) => `${day.slice(0, 8)}01`

function shiftMonth(day: string, n: number) {
  const [y, m] = day.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 10)
}

const daysBetween = (first: string, last: string) => {
  const out = [first]
  while (out[out.length - 1] !== last)
    out.push(shiftDay(out.at(-1) as string, 1))
  return out
}

const fmt = (day: string, options: Intl.DateTimeFormatOptions) =>
  noon(day).toLocaleDateString('pt-BR', { ...options, timeZone: TZ })

/** Os dias da tela, o intervalo que o servidor lê e o título do período. */
export function periodOf(view: AgendaView, cursor: string) {
  let days: string[]
  let title: string
  if (view === 'week') {
    const first = weekStart(cursor)
    days = daysBetween(first, shiftDay(first, 6))
    title = `Semana de ${fmt(first, { day: 'numeric', month: 'short' })}`
  } else if (view === 'day') {
    days = [cursor]
    title = fmt(cursor, { weekday: 'long', day: 'numeric', month: 'short' })
  } else {
    const first = monthStart(cursor)
    const last = shiftDay(shiftMonth(cursor, 1), -1)
    days =
      view === 'month'
        ? daysBetween(weekStart(first), shiftDay(weekStart(last), 6))
        : daysBetween(first, last)
    title = fmt(first, { month: 'long', year: 'numeric' })
  }
  return {
    days,
    title: title.charAt(0).toUpperCase() + title.slice(1),
    from: brasiliaDayStart(days[0] as string),
    to: brasiliaDayStart(shiftDay(days.at(-1) as string, 1))
  }
}

/** Anterior (-1) ou próximo (+1) período. */
export function stepCursor(view: AgendaView, cursor: string, dir: 1 | -1) {
  if (view === 'week') return shiftDay(cursor, 7 * dir)
  if (view === 'day') return shiftDay(cursor, dir)
  return shiftMonth(cursor, dir)
}

/** O instante de um dia + minutos, em Brasília. */
export const atMinutes = (day: string, minutes: number) =>
  new Date(brasiliaDayStart(day).getTime() + minutes * MINUTE)

/** Minutos desde a meia-noite de Brasília do próprio dia. */
export const minutesOf = (at: Date) =>
  Math.round(
    (at.getTime() - brasiliaDayStart(brasiliaDay(at)).getTime()) / MINUTE
  )

/** `2026-12-06T14:30` para o `<input type="datetime-local">`, em Brasília. */
export function toLocalInput(at: Date) {
  const m = minutesOf(at)
  const hh = String(Math.floor(m / 60)).padStart(2, '0')
  const mm = String(m % 60).padStart(2, '0')
  return `${brasiliaDay(at)}T${hh}:${mm}`
}

/** O contrário: o valor do campo lido como hora de Brasília. */
export function fromLocalInput(value: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!match) return null
  return atMinutes(match[1] as string, Number(match[2]) * 60 + Number(match[3]))
}

/** Sem acento, sem caixa: a busca da tela. */
export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

/** Cabeçalho do dia: "Dom 6", "Segunda-feira, 7 de dez.". */
export const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) => {
  const text = fmt(day, options)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Lado a lado só quando se encostam: os itens que se cruzam (direta ou
 * indiretamente) formam um grupo, e cada um ganha a faixa e o total de
 * faixas do seu grupo. Grupo com mais de `max` faixas mostra as primeiras
 * `max - 1` e junta o resto em `overflow` ("+N" na última faixa).
 */
export function lanes<T extends { start: number; end: number }>(
  items: T[],
  max = Number.POSITIVE_INFINITY
) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const placed: Array<{ item: T; lane: number; total: number }> = []
  const overflow: Array<{
    n: number
    start: number
    end: number
    lane: number
    total: number
  }> = []
  let group: Array<{ item: T; lane: number; total: number }> = []
  let ends: number[] = []
  let groupEnd = Number.NEGATIVE_INFINITY
  const close = () => {
    const total = Math.max(1, ends.length)
    if (total > max) {
      const over = group.filter((p) => p.lane >= max - 1)
      overflow.push({
        n: over.length,
        start: Math.min(...over.map((p) => p.item.start)),
        end: Math.max(...over.map((p) => p.item.end)),
        lane: max - 1,
        total: max
      })
      group = group.filter((p) => p.lane < max - 1)
    }
    for (const p of group) p.total = Math.min(total, max)
    placed.push(...group)
    group = []
    ends = []
  }
  for (const item of sorted) {
    if (item.start >= groupEnd) close()
    let lane = ends.findIndex((end) => end <= item.start)
    if (lane < 0) lane = ends.length
    ends[lane] = item.end
    groupEnd = group.length ? Math.max(groupEnd, item.end) : item.end
    group.push({ item, lane, total: 1 })
  }
  close()
  return Object.assign(placed, { overflow })
}
