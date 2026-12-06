import {
  and,
  asc,
  db,
  eq,
  isNotNull,
  isNull,
  sql
} from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'
import { user } from '@findsports_oficial/db/schema/auth'
import { crmLead, crmTask } from '@findsports_oficial/db/schema/crm'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'

/*
 * Tarefas do Comercial (`docs/houdini-comercial.md`, "Tarefas"). Tudo é do
 * time: sem dono, `created_by` só mostra quem criou. Toda escrita vai ao
 * Grimório com `targetType` `crm` e o título da tarefa como alvo.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Actor = { id: string; name: string }

const id = z.string().min(1).max(255)
const idInput = z.object({ id })

/** Texto opcional: vazio vira `null`. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

const taskFields = {
  leadId: id,
  title: z.string().trim().min(1).max(200),
  type: optText(40),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  /** ISO. Com `dueAllDay`, vale só o dia de Brasília. */
  dueAt: z
    .string()
    .datetime()
    .nullish()
    .transform((v) => (v ? new Date(v) : null)),
  /** Só data: vence no fim do dia, não numa hora. */
  dueAllDay: z.boolean().default(false),
  description: optText(5000)
}

/**
 * Tarefa só data guarda o início do dia de Brasília em `due_at`; sem
 * vencimento não há "dia todo".
 */
function normalizeDue(dueAt: Date | null, dueAllDay: boolean) {
  if (!dueAt) return { dueAt: null, dueAllDay: false }
  return {
    dueAt: dueAllDay ? brasiliaDayStart(brasiliaDay(dueAt)) : dueAt,
    dueAllDay
  }
}

const actorOf = (ctx: { session: { user: { id: string; name: string } } }) => ({
  id: ctx.session.user.id,
  name: ctx.session.user.name
})

function action(
  tx: Tx,
  actor: Actor,
  kind: Parameters<typeof recordAdminAction>[0]['kind'],
  task: { id: string; title: string },
  rest: { before?: unknown; after?: unknown; detail?: unknown } = {}
) {
  return recordAdminAction(
    {
      kind,
      actorId: actor.id,
      actorName: actor.name,
      targetType: 'crm',
      targetId: task.id,
      targetLabel: task.title,
      before: rest.before ?? null,
      after: rest.after ?? null,
      detail: rest.detail ?? null
    },
    tx
  )
}

async function lockTask(tx: Tx, taskId: string) {
  const [task] = await tx
    .select()
    .from(crmTask)
    .where(eq(crmTask.id, taskId))
    .for('update')
  if (!task) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Tarefa não encontrada.'
    })
  }
  return task
}

async function assertLead(tx: Tx, leadId: string) {
  const [lead] = await tx
    .select({ id: crmLead.id, companyName: crmLead.companyName })
    .from(crmLead)
    .where(eq(crmLead.id, leadId))
  if (!lead) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Lead não encontrado.' })
  }
  return lead
}

const TASK_COLUMNS = [
  'leadId',
  'title',
  'type',
  'priority',
  'dueAt',
  'dueAllDay',
  'description'
] as const

const same = (a: unknown, b: unknown) =>
  a instanceof Date || b instanceof Date
    ? (a as Date | null)?.getTime() === (b as Date | null)?.getTime()
    : a === b

/** Conclui ou reabre; repetir não grava nada. */
function setDone(done: boolean) {
  return adminProcedure.input(idInput).mutation(({ ctx, input }) =>
    db.transaction(async (tx) => {
      const task = await lockTask(tx, input.id)
      if (Boolean(task.doneAt) === done) return { id: task.id, changed: false }
      const now = new Date()
      await tx
        .update(crmTask)
        .set({ doneAt: done ? now : null, updatedAt: now })
        .where(eq(crmTask.id, task.id))
      await action(
        tx,
        actorOf(ctx),
        done ? 'crm.task_complete' : 'crm.task_reopen',
        task
      )
      return { id: task.id, changed: true }
    })
  )
}

export const houdiniCrmTasksRouter = router({
  list: adminProcedure
    .input(
      z.object({
        type: z.string().trim().min(1).max(40).optional(),
        leadId: id.optional(),
        status: z.enum(['open', 'done', 'all']).default('all')
      })
    )
    .query(({ input }) =>
      db
        .select({
          id: crmTask.id,
          title: crmTask.title,
          type: crmTask.type,
          priority: crmTask.priority,
          dueAt: crmTask.dueAt,
          dueAllDay: crmTask.dueAllDay,
          description: crmTask.description,
          doneAt: crmTask.doneAt,
          createdAt: crmTask.createdAt,
          createdByName: user.name,
          lead: {
            id: crmLead.id,
            companyName: crmLead.companyName,
            contactName: crmLead.contactName,
            phone: crmLead.phone,
            email: crmLead.email
          }
        })
        .from(crmTask)
        .innerJoin(crmLead, eq(crmLead.id, crmTask.leadId))
        .leftJoin(user, eq(user.id, crmTask.createdBy))
        .where(
          and(
            input.type ? eq(crmTask.type, input.type) : undefined,
            input.leadId ? eq(crmTask.leadId, input.leadId) : undefined,
            input.status === 'open' ? isNull(crmTask.doneAt) : undefined,
            input.status === 'done' ? isNotNull(crmTask.doneAt) : undefined
          )
        )
        .orderBy(
          sql`${crmTask.dueAt} ASC NULLS LAST`,
          asc(crmTask.createdAt),
          asc(crmTask.id)
        )
        // ponytail: lista inteira até o teto; paginar quando passar de milhares.
        .limit(2000)
    ),

  create: adminProcedure
    .input(z.object(taskFields))
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const lead = await assertLead(tx, input.leadId)
        Object.assign(input, normalizeDue(input.dueAt, input.dueAllDay))
        const [task] = await tx
          .insert(crmTask)
          .values({ ...input, createdBy: ctx.session.user.id })
          .returning({ id: crmTask.id, title: crmTask.title })
        if (!task) throw new Error('tarefa não criada')
        await action(tx, actorOf(ctx), 'crm.task_create', task, {
          after: { ...input, lead: lead.companyName }
        })
        return { id: task.id }
      })
    ),

  update: adminProcedure
    .input(
      z.object({
        id,
        ...z.object(taskFields).partial().shape,
        // Sem o `.default` do create: no `partial` ele ainda valeria.
        priority: z.enum(['low', 'medium', 'high']).optional(),
        dueAllDay: z.boolean().optional()
      })
    )
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const task = await lockTask(tx, input.id)
        if (input.dueAt !== undefined || input.dueAllDay !== undefined) {
          Object.assign(
            input,
            normalizeDue(
              input.dueAt === undefined ? task.dueAt : input.dueAt,
              input.dueAllDay ?? task.dueAllDay
            )
          )
        }
        const before: Record<string, unknown> = {}
        const after: Record<string, unknown> = {}
        for (const key of TASK_COLUMNS) {
          if (input[key] !== undefined && !same(input[key], task[key])) {
            before[key] = task[key]
            after[key] = input[key]
          }
        }
        if (!Object.keys(after).length) return { id: task.id, changed: false }
        if (after.leadId) await assertLead(tx, after.leadId as string)
        await tx
          .update(crmTask)
          .set({ ...after, updatedAt: new Date() })
          .where(eq(crmTask.id, task.id))
        await action(
          tx,
          actorOf(ctx),
          'crm.task_update',
          { id: task.id, title: (after.title as string) ?? task.title },
          { before, after }
        )
        return { id: task.id, changed: true }
      })
    ),

  complete: setDone(true),
  reopen: setDone(false),

  delete: adminProcedure.input(idInput).mutation(({ ctx, input }) =>
    db.transaction(async (tx) => {
      const task = await lockTask(tx, input.id)
      await tx.delete(crmTask).where(eq(crmTask.id, task.id))
      await action(tx, actorOf(ctx), 'crm.task_delete', task, {
        before: { title: task.title, type: task.type, leadId: task.leadId }
      })
      return { id: task.id }
    })
  )
})
