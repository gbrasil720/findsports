import { db, eq } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import { crmEvent, crmLead, crmTask } from '@findsports_oficial/db/schema/crm'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import { readAgenda } from '../lib/crm/agenda'

/*
 * Agenda do Comercial (`docs/houdini-comercial.md`): compromissos e as
 * tarefas com vencimento. Toda escrita vai ao Grimório (`crm.event_*`,
 * `crm.task_complete`/`crm.task_reopen`) com `targetType` `crm`.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Actor = { id: string; name: string }

/** As seis cores da agenda: tokens `--hd-cal-*` do Houdini. */
export const CRM_EVENT_COLORS = [
  'blue',
  'green',
  'yellow',
  'red',
  'purple',
  'gray'
] as const

const DAY_MS = 24 * 60 * 60 * 1000
const idSchema = z.string().min(1).max(255)

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

const eventInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: optText(5000),
    location: optText(300),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    category: optText(40),
    color: z.enum(CRM_EVENT_COLORS).nullish(),
    leadId: idSchema.nullish()
  })
  .refine((e) => Date.parse(e.endsAt) > Date.parse(e.startsAt), {
    message: 'O fim tem de ser depois do início.',
    path: ['endsAt']
  })

const actorOf = (ctx: { session: { user: { id: string; name: string } } }) => ({
  id: ctx.session.user.id,
  name: ctx.session.user.name
})

function action(
  tx: Tx,
  actor: Actor,
  kind:
    | 'crm.event_create'
    | 'crm.event_update'
    | 'crm.event_delete'
    | 'crm.task_complete'
    | 'crm.task_reopen',
  target: { id: string; label: string },
  rest: { before?: unknown; after?: unknown; detail?: unknown } = {}
) {
  return recordAdminAction(
    {
      kind,
      actorId: actor.id,
      actorName: actor.name,
      targetType: 'crm',
      targetId: target.id,
      targetLabel: target.label,
      before: rest.before ?? null,
      after: rest.after ?? null,
      detail: rest.detail ?? null
    },
    tx
  )
}

async function assertLead(tx: Tx, leadId: string | null | undefined) {
  if (!leadId) return
  const [found] = await tx
    .select({ id: crmLead.id })
    .from(crmLead)
    .where(eq(crmLead.id, leadId))
  if (!found) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Lead não encontrado.' })
  }
}

function toRow(input: z.infer<typeof eventInput>) {
  return {
    title: input.title,
    description: input.description,
    location: input.location,
    startsAt: new Date(input.startsAt),
    endsAt: new Date(input.endsAt),
    category: input.category,
    color: input.color ?? null,
    leadId: input.leadId ?? null
  }
}

async function lockEvent(tx: Tx, id: string) {
  const [event] = await tx
    .select()
    .from(crmEvent)
    .where(eq(crmEvent.id, id))
    .for('update')
  if (!event) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Compromisso não encontrado.'
    })
  }
  return event
}

/** O que o Grimório guarda de um compromisso: sem descrição longa. */
const summary = (e: {
  title: string
  startsAt: Date
  endsAt: Date
  category: string | null
  location: string | null
}) => ({
  title: e.title,
  startsAt: e.startsAt.toISOString(),
  endsAt: e.endsAt.toISOString(),
  category: e.category,
  location: e.location
})

export const houdiniCrmAgendaRouter = router({
  /** Compromissos que cruzam o intervalo e tarefas que vencem nele. */
  range: adminProcedure
    .input(
      z
        .object({ from: z.string().datetime(), to: z.string().datetime() })
        .refine(
          (r) =>
            Date.parse(r.to) > Date.parse(r.from) &&
            Date.parse(r.to) - Date.parse(r.from) <= 100 * DAY_MS,
          { message: 'Intervalo de até 100 dias.' }
        )
    )
    .query(({ input }) =>
      readAgenda({ from: new Date(input.from), to: new Date(input.to) })
    ),

  create: adminProcedure.input(eventInput).mutation(({ ctx, input }) => {
    const actor = actorOf(ctx)
    const row = toRow(input)
    return db.transaction(async (tx) => {
      await assertLead(tx, row.leadId)
      const [created] = await tx
        .insert(crmEvent)
        .values({ ...row, createdBy: actor.id })
        .returning({ id: crmEvent.id })
      if (!created) throw new Error('compromisso não criado')
      await action(
        tx,
        actor,
        'crm.event_create',
        { id: created.id, label: row.title },
        { after: summary(row) }
      )
      return { id: created.id }
    })
  }),

  update: adminProcedure
    .input(eventInput.and(z.object({ id: idSchema })))
    .mutation(({ ctx, input }) => {
      const actor = actorOf(ctx)
      const row = toRow(input)
      return db.transaction(async (tx) => {
        const event = await lockEvent(tx, input.id)
        await assertLead(tx, row.leadId)
        await tx
          .update(crmEvent)
          .set({ ...row, updatedAt: new Date() })
          .where(eq(crmEvent.id, input.id))
        await action(
          tx,
          actor,
          'crm.event_update',
          { id: event.id, label: row.title },
          { before: summary(event), after: summary(row) }
        )
        return { id: event.id }
      })
    }),

  delete: adminProcedure
    .input(z.object({ id: idSchema }))
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const event = await lockEvent(tx, input.id)
        await tx.delete(crmEvent).where(eq(crmEvent.id, input.id))
        await action(
          tx,
          actorOf(ctx),
          'crm.event_delete',
          { id: event.id, label: event.title },
          { before: summary(event) }
        )
        return { id: event.id }
      })
    ),

  /** Concluir (ou desfazer) a tarefa direto da agenda. */
  setTaskDone: adminProcedure
    .input(z.object({ id: idSchema, done: z.boolean() }))
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const [task] = await tx
          .select({
            id: crmTask.id,
            title: crmTask.title,
            doneAt: crmTask.doneAt
          })
          .from(crmTask)
          .where(eq(crmTask.id, input.id))
          .for('update')
        if (!task) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Tarefa não encontrada.'
          })
        }
        if (Boolean(task.doneAt) === input.done) return { id: task.id }
        const now = new Date()
        await tx
          .update(crmTask)
          .set({ doneAt: input.done ? now : null, updatedAt: now })
          .where(eq(crmTask.id, task.id))
        await action(
          tx,
          actorOf(ctx),
          input.done ? 'crm.task_complete' : 'crm.task_reopen',
          { id: task.id, label: task.title }
        )
        return { id: task.id }
      })
    )
})
