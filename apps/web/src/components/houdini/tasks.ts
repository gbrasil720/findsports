import { phoneDigits } from '@findsports_oficial/api/lib/crm/text'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'

import { formatTime } from './format'

/*
 * Contas puras das Tarefas do Comercial: em que grupo cada uma cai, o
 * vencimento em Brasília e os links de contato. Tarefa só data
 * (`dueAllDay`) guarda o início do dia e vence no fim dele.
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

type Dated = {
  dueAt: Date | string | null
  dueAllDay?: boolean
  doneAt: Date | string | null
}

/** Feita, sem data, ou pelo dia de Brasília contra hoje. */
export function taskGroup(task: Dated, now = new Date()): TaskGroup {
  if (task.doneAt) return 'done'
  if (!task.dueAt) return 'none'
  const day = brasiliaDay(task.dueAt)
  const today = brasiliaDay(now)
  if (day < today) return 'overdue'
  if (day > today) return 'upcoming'
  // Hoje com hora que já passou já está atrasada; só data vale o dia todo.
  return !task.dueAllDay && new Date(task.dueAt) < now ? 'overdue' : 'today'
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
export function dueParts(dueAt: Date | string | null, allDay = false) {
  if (!dueAt) return { day: '', time: '' }
  return {
    day: brasiliaDay(dueAt),
    time: allDay ? '' : formatTime(dueAt)
  }
}

/** "hoje 14:00", "amanhã", "ontem 09:30", "12/12 10:00". */
export function dueLabel(
  dueAt: Date | string,
  allDay = false,
  now = new Date()
): string {
  const day = brasiliaDay(dueAt)
  const time = allDay ? '' : ` ${formatTime(dueAt)}`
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

/** `wa.me` com o 55 do Brasil na frente dos dígitos e, se houver, o texto. */
export const waLink = (phone: string | null, text?: string | null) => {
  const digits = phoneDigits(phone)
  if (!digits) return null
  const url = `https://wa.me/55${digits}`
  return text ? `${url}?text=${encodeURIComponent(text)}` : url
}

export const mailtoLink = (
  email: string | null,
  subject: string,
  body: string
) =>
  email
    ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    : null
