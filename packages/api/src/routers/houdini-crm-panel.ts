import { db, eq, inArray, sql } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  brasiliaDaySql,
  onBrasiliaDaysSql
} from '@findsports_oficial/db/event-window-sql'
import {
  CRM_LEAD_STATUSES,
  crmCallSession,
  crmEvent,
  crmInteraction,
  crmLead,
  crmTask
} from '@findsports_oficial/db/schema/crm'
import { bar, subscription } from '@findsports_oficial/db/schema/platform'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import { readCrmConfig } from '../lib/crm/config'
import {
  addDays,
  monthRange,
  paidSince,
  perWeek,
  weekStart,
  weeksOfMonth
} from '../lib/crm/panel'
import { intervalOf, isPaying, mrrOf, payingColumns } from './houdini-numbers'

/*
 * Painel, metas e sessões de chamada do Comercial
 * (`docs/houdini-comercial.md`). Tudo é do time: nada filtra por quem fez.
 * As definições de cada número estão na spec, seção Metas.
 */

/** A categoria da agenda que conta como reunião agendada. */
const MEETING_CATEGORY = 'Reunião'

const OPEN_STATUSES = CRM_LEAD_STATUSES.filter(
  (s) => s !== 'closed' && s !== 'lost'
)

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** `ts` em `[from, to)`, dias de Brasília. */
const between = (
  ts: Parameters<typeof onBrasiliaDaysSql>[0],
  from: string,
  to: string
) => onBrasiliaDaysSql(ts, from, daysBetween(from, to))

const count = (where: ReturnType<typeof sql>) =>
  sql<number>`(count(*) filter (where ${where}))::int`

const prospecting = sql`${crmInteraction.kind} <> 'stage'`

export const houdiniCrmPanelRouter = router({
  overview: adminProcedure
    .input(
      z.object({
        year: z.number().int().min(2024).max(2100),
        month: z.number().int().min(1).max(12)
      })
    )
    .query(async ({ input }) => {
      const today = brasiliaDay(new Date())
      const tomorrow = addDays(today, 1)
      const week = weekStart(today)
      const weekEnd = addDays(week, 7)
      const { start, end } = monthRange(input.year, input.month)
      const isWeek = (ts: Parameters<typeof between>[0]) =>
        between(ts, week, weekEnd)
      const isMonth = (ts: Parameters<typeof between>[0]) =>
        between(ts, start, end)

      const [
        goals,
        paying,
        leads,
        [acts],
        [calls],
        [meetings],
        prospectingDays,
        [nextTask]
      ] = await Promise.all([
        readCrmConfig().then((c) => c['crm.goals']),
        // Assinaturas pagas de bares ligados a um lead (cada bar uma vez).
        db
          .select({
            barId: bar.id,
            barName: bar.name,
            createdAt: subscription.createdAt,
            currentPeriodEnd: subscription.currentPeriodEnd,
            ...payingColumns
          })
          .from(subscription)
          .innerJoin(bar, eq(bar.id, subscription.barId))
          .where(
            sql`${isPaying} AND ${inArray(
              bar.id,
              db.select({ id: crmLead.barId }).from(crmLead)
            )}`
          ),
        db
          .select({
            status: crmLead.status,
            n: sql<number>`count(*)::int`,
            novos: count(isMonth(crmLead.createdAt))
          })
          .from(crmLead)
          .groupBy(crmLead.status),
        db
          .select({
            prospectingWeek: count(
              sql`${prospecting} AND ${isWeek(crmInteraction.createdAt)}`
            ),
            callsWeek: count(
              sql`${crmInteraction.kind} = 'call' AND ${isWeek(crmInteraction.createdAt)}`
            ),
            callsToday: count(
              sql`${crmInteraction.kind} = 'call' AND ${between(crmInteraction.createdAt, today, tomorrow)}`
            ),
            closedMonth: count(
              sql`${crmInteraction.kind} = 'stage' AND ${crmInteraction.toStatus} = 'closed' AND ${isMonth(crmInteraction.createdAt)}`
            )
          })
          .from(crmInteraction),
        db
          .select({
            week: sql<number>`coalesce(sum(${crmCallSession.calls}) filter (where ${isWeek(crmCallSession.startedAt)}), 0)::int`,
            today: sql<number>`coalesce(sum(${crmCallSession.calls}) filter (where ${between(crmCallSession.startedAt, today, tomorrow)}), 0)::int`
          })
          .from(crmCallSession),
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(crmEvent)
          .where(
            sql`${crmEvent.category} = ${MEETING_CATEGORY} AND ${isMonth(crmEvent.createdAt)}`
          ),
        // Prospecções por dia nas semanas que tocam o mês, só as do mês.
        db
          .select({
            day: sql<string>`${brasiliaDaySql(crmInteraction.createdAt)}::text`,
            n: sql<number>`count(*)::int`
          })
          .from(crmInteraction)
          .where(sql`${prospecting} AND ${isMonth(crmInteraction.createdAt)}`)
          .groupBy(sql`1`),
        // A tarefa mais próxima não feita: a mais atrasada primeiro.
        db
          .select({
            id: crmTask.id,
            title: crmTask.title,
            dueAt: crmTask.dueAt,
            type: crmTask.type,
            leadId: crmLead.id,
            company: crmLead.companyName
          })
          .from(crmTask)
          .innerJoin(crmLead, eq(crmLead.id, crmTask.leadId))
          .where(sql`${crmTask.doneAt} IS NULL`)
          .orderBy(sql`${crmTask.dueAt} ASC NULLS LAST`, crmTask.createdAt)
          .limit(1)
      ])

      const bars = paying.map((p) => ({
        ...p,
        mrr: mrrOf(p),
        since: brasiliaDay(
          paidSince({
            createdAt: p.createdAt,
            currentPeriodEnd: p.currentPeriodEnd,
            interval: intervalOf(p) === 'year' ? 'year' : 'month'
          })
        )
      }))
      const sumMrr = (rows: typeof bars) =>
        Math.round(rows.reduce((a, b) => a + b.mrr, 0))
      const newInMonth = bars.filter((b) => b.since >= start && b.since < end)
      const byMonth = Array.from({ length: 12 }, (_, i) => {
        const range = monthRange(input.year, i + 1)
        return {
          day: range.start,
          n: sumMrr(
            bars.filter((b) => b.since >= range.start && b.since < range.end)
          )
        }
      })

      const byStatus = new Map(leads.map((l) => [l.status, l.n]))
      const totalLeads = leads.reduce((a, l) => a + l.n, 0)
      const pipeline = OPEN_STATUSES.map((status) => ({
        status,
        n: byStatus.get(status) ?? 0
      }))
      const weeks = perWeek(
        weeksOfMonth(input.year, input.month),
        prospectingDays
      )

      return {
        year: input.year,
        month: input.month,
        goals,
        revenue: {
          mrr: sumMrr(bars),
          payingBars: bars.length,
          ticket: bars.length ? Math.round(sumMrr(bars) / bars.length) : 0,
          newRevenue: sumMrr(newInMonth),
          newSubscriptions: newInMonth.length,
          closedLeads: byStatus.get('closed') ?? 0,
          totalLeads,
          byMonth
        },
        pipeline,
        prospecting: {
          weeks,
          month: weeks.reduce((a, w) => a + w.n, 0),
          week: acts?.prospectingWeek ?? 0
        },
        calls: {
          today: (acts?.callsToday ?? 0) + (calls?.today ?? 0),
          week: (acts?.callsWeek ?? 0) + (calls?.week ?? 0)
        },
        newLeads: leads.reduce((a, l) => a + l.novos, 0),
        meetings: meetings?.n ?? 0,
        closed: acts?.closedMonth ?? 0,
        top: [...bars]
          .sort((a, b) => b.mrr - a.mrr)
          .slice(0, 5)
          .map((b) => ({
            barId: b.barId,
            name: b.barName,
            plan: b.plan,
            provider: b.provider,
            mrr: Math.round(b.mrr)
          })),
        nextTask: nextTask ?? null
      }
    }),

  sessions: router({
    /** O cronômetro do navegador, salvo: início, duração e ligações. */
    save: adminProcedure
      .input(
        z.object({
          startedAt: z.string().datetime(),
          durationSeconds: z.number().int().min(0).max(86_400),
          calls: z.number().int().min(0).max(10_000)
        })
      )
      .mutation(async ({ ctx, input }) => {
        if (!input.calls && !input.durationSeconds) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Nada a salvar: a sessão está zerada.'
          })
        }
        const startedAt = new Date(input.startedAt)
        if (startedAt.getTime() > Date.now() + 60_000) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'A sessão não pode começar no futuro.'
          })
        }
        const actor = ctx.session.user
        return db.transaction(async (tx) => {
          const [row] = await tx
            .insert(crmCallSession)
            .values({
              startedAt,
              durationSeconds: input.durationSeconds,
              calls: input.calls,
              createdBy: actor.id
            })
            .returning({ id: crmCallSession.id })
          const id = row?.id as string
          await recordAdminAction(
            {
              kind: 'crm.call_session',
              actorId: actor.id,
              actorName: actor.name,
              targetType: 'crm',
              targetId: id,
              targetLabel: 'Sessão de chamada',
              before: null,
              after: null,
              detail: {
                calls: input.calls,
                durationSeconds: input.durationSeconds
              }
            },
            tx
          )
          return { id }
        })
      })
  })
})
