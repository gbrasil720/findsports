import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { ONBOARDING_TRIAL } from '../plan-limits'

/*
 * Contas puras do Painel do Comercial (`docs/houdini-comercial.md`, Metas e
 * Painel): os períodos de Brasília e quando uma assinatura começou a pagar.
 * Sem banco: o Houdini lê o cabeçalho daqui também. Dias são "AAAA-MM-DD" de
 * Brasília, sempre por `brasiliaDay`.
 */

const DAY_MS = 86_400_000

/** O dia de calendário `day` mais `n` dias. */
export const addDays = (day: string, n: number) =>
  brasiliaDay(`${day}T15:00:00Z`, n)

/** Dia da semana de um dia de calendário: 0 = segunda … 6 = domingo. */
const weekdayIndex = (day: string) =>
  (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7

/** A segunda-feira da semana de `day` (a semana vai de segunda a domingo). */
export const weekStart = (day: string) => addDays(day, -weekdayIndex(day))

/** O número da semana no ano, ISO 8601: "SEMANA 49" em 6/12/2026. */
export function isoWeek(day: string) {
  const thursday = new Date(`${addDays(day, 3 - weekdayIndex(day))}T12:00:00Z`)
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1, 12)
  return 1 + Math.floor((thursday.getTime() - jan1) / DAY_MS / 7)
}

export const quarterOf = (day: string) =>
  Math.ceil(Number(day.slice(5, 7)) / 3)

const pad = (n: number) => String(n).padStart(2, '0')

/** O mês como `[primeiro dia, primeiro dia do mês seguinte)`. */
export function monthRange(year: number, month: number) {
  const next = month === 12 ? [year + 1, 1] : [year, month + 1]
  return {
    start: `${year}-${pad(month)}-01`,
    end: `${next[0]}-${pad(next[1] as number)}-01`
  }
}

/** As segundas-feiras das semanas que tocam o mês, na ordem. */
export function weeksOfMonth(year: number, month: number) {
  const { start, end } = monthRange(year, month)
  const weeks: string[] = []
  for (let w = weekStart(start); w < end; w = addDays(w, 7)) weeks.push(w)
  return weeks
}

/** Soma contagens por dia nas semanas de `weeks` (segundas-feiras). */
export function perWeek(
  weeks: string[],
  days: ReadonlyArray<{ day: string; n: number }>
) {
  const totals = new Map(weeks.map((w) => [w, 0]))
  for (const d of days) {
    const w = weekStart(d.day)
    const at = totals.get(w)
    if (at !== undefined) totals.set(w, at + d.n)
  }
  return weeks.map((day) => ({ day, n: totals.get(day) ?? 0 }))
}

/** "T4 · SEMANA 49 · DOMINGO, 6 DE DEZ", no relógio de Brasília. */
export function panelHeader(now: Date = new Date()) {
  const day = brasiliaDay(now)
  const at = new Date(`${day}T12:00:00Z`)
  const weekday = at
    .toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' })
    .replace('-feira', '')
  const month = at
    .toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' })
    .replace('.', '')
  return `T${quarterOf(day)} · SEMANA ${isoWeek(day)} · ${weekday}, ${Number(day.slice(8))} DE ${month}`.toUpperCase()
}

/** "N / meta" em %: sem meta, `null` (a tela diz que falta a meta). */
export const progress = (n: number, goal: number) =>
  goal > 0 ? Math.round((n / goal) * 100) : null

const TRIAL_MS = ONBOARDING_TRIAL.days * DAY_MS

/**
 * Quando a assinatura paga começou a pagar. O banco não guarda a data do
 * primeiro pagamento; sobram o fim do período pago e quando a linha nasceu
 * (o cadastro, que abre o teste de 90 dias). O primeiro pagamento é o fim do
 * teste, ou o começo do ciclo atual se o bar contratou antes ("Autorizar
 * agora"): o menor dos dois. Renovação não muda a data, porque o fim do
 * teste é fixo.
 *
 * ponytail: bar que pagou meses depois de o teste vencer aparece como novo
 * no fim do teste, o de antes do teste no cadastro 90 dias depois de criado,
 * e quem contratou antes do fim do teste anda até ele a cada renovação. Uma coluna `subscription.paid_since`, gravada no primeiro
 * pagamento pelo webhook, acaba com o palpite.
 */
export function paidSince(row: {
  createdAt: Date
  currentPeriodEnd: Date | null
  interval: 'month' | 'year'
}) {
  const trialEnd = row.createdAt.getTime() + TRIAL_MS
  if (!row.currentPeriodEnd) return new Date(trialEnd)
  const cycleStart = new Date(row.currentPeriodEnd)
  if (row.interval === 'year')
    cycleStart.setUTCFullYear(cycleStart.getUTCFullYear() - 1)
  else cycleStart.setUTCMonth(cycleStart.getUTCMonth() - 1)
  return new Date(Math.min(trialEnd, cycleStart.getTime()))
}
