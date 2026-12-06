import { phoneDigits } from '@findsports_oficial/api/lib/crm/text'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'

import { formatTime } from './format'

/*
 * Contas puras das Tarefas do Comercial: em que grupo cada uma cai, o
 * vencimento em Brasília e os links de contato.
 *
 * Sem coluna de "só data": tarefa sem hora vence às 00:00 de Brasília, e
 * 00:00 é lido como "sem hora". ponytail: quem quiser meia-noite de verdade
 * põe 00:01; coluna própria se isso incomodar.
 */

export type TaskGroup = 'overdue' | 'today' | 'upcoming' | 'none' | 'done'

export const GROUP_ORDER: readonly TaskGroup[] = [
  'overdue',
  'today',
  'upcoming',
  'none',
  'done'
]

export const GROUP_LABEL: Record<TaskGroup, string> = {
  overdue: 'Atrasadas',
  today: 'Hoje',
  upcoming: 'Próximas',
  none: 'Sem data',
  done: 'Feitas'
}

type Dated = { dueAt: Date | string | null; doneAt: Date | string | null }

export function hasTime(dueAt: Date | string): boolean {
  return formatTime(dueAt) !== '00:00'
}

/** Feita, sem data, ou pelo dia de Brasília contra hoje. */
export function taskGroup(task: Dated, now = new Date()): TaskGroup {
  if (task.doneAt) return 'done'
  if (!task.dueAt) return 'none'
  const day = brasiliaDay(task.dueAt)
  const today = brasiliaDay(now)
  if (day < today) return 'overdue'
  if (day > today) return 'upcoming'
  // Hoje com hora que já passou já está atrasada; sem hora, vale o dia todo.
  return hasTime(task.dueAt) && new Date(task.dueAt) < now ? 'overdue' : 'today'
}

/** Os grupos na ordem da tela, só os que têm tarefa. Feitas: a mais recente primeiro. */
export function groupTasks<T extends Dated>(
  tasks: readonly T[],
  now = new Date()
): { group: TaskGroup; tasks: T[] }[] {
  const by = new Map<TaskGroup, T[]>()
  for (const task of tasks) {
    const group = taskGroup(task, now)
    by.set(group, [...(by.get(group) ?? []), task])
  }
  by.get('done')?.sort(
    (a, b) =>
      new Date(b.doneAt as Date).getTime() -
      new Date(a.doneAt as Date).getTime()
  )
  return GROUP_ORDER.filter((g) => by.has(g)).map((group) => ({
    group,
    tasks: by.get(group) as T[]
  }))
}

/** Data ("2026-12-07") e hora opcional ("14:30") de Brasília, em ISO. */
export function dueFromParts(day: string, time: string): string | null {
  if (!day) return null
  const [h = 0, m = 0] = time.split(':').map(Number)
  return new Date(
    brasiliaDayStart(day).getTime() + (h * 60 + m) * 60_000
  ).toISOString()
}

/** O inverso, para editar. */
export function dueParts(dueAt: Date | string | null) {
  if (!dueAt) return { day: '', time: '' }
  return {
    day: brasiliaDay(dueAt),
    time: hasTime(dueAt) ? formatTime(dueAt) : ''
  }
}

/** "hoje 14:00", "amanhã", "ontem 09:30", "12/12 10:00". */
export function dueLabel(dueAt: Date | string, now = new Date()): string {
  const day = brasiliaDay(dueAt)
  const time = hasTime(dueAt) ? ` ${formatTime(dueAt)}` : ''
  const name =
    day === brasiliaDay(now)
      ? 'hoje'
      : day === brasiliaDay(now, 1)
        ? 'amanhã'
        : day === brasiliaDay(now, -1)
          ? 'ontem'
          : `${day.slice(8, 10)}/${day.slice(5, 7)}`
  return `${name}${time}`
}

export const telLink = (phone: string | null) => {
  const digits = (phone ?? '').replace(/[^\d+]/g, '')
  return digits ? `tel:${digits}` : null
}

/** `wa.me` com o 55 do Brasil na frente dos dígitos. */
export const waLink = (phone: string | null) => {
  const digits = phoneDigits(phone)
  return digits ? `https://wa.me/55${digits}` : null
}

export const mailtoLink = (
  email: string | null,
  subject: string,
  body: string
) =>
  email
    ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    : null
