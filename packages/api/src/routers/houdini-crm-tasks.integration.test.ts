import { expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { crmLead, crmTask } from '@findsports_oficial/db/schema/crm'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, refusal } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

async function setup() {
  const { db, appRouter } = await load()
  const adminId = crypto.randomUUID()
  await db.insert(user).values({
    id: adminId,
    name: 'Admin das Tarefas',
    email: `${adminId}@integration.invalid`,
    emailVerified: true,
    role: 'admin'
  })
  const admin = appRouter.createCaller(contextFor(adminId, 'admin'))
  const tag = crypto.randomUUID().slice(0, 8)
  const leads = await db
    .insert(crmLead)
    .values([
      {
        companyName: `Boteco ${tag}`,
        contactName: 'Márcia',
        phone: '(11) 98765-4321',
        email: 'marcia@boteco.invalid'
      },
      { companyName: `Bar do Zé ${tag}`, contactName: 'José' }
    ])
    .returning({ id: crmLead.id })
  const [a, b] = leads.map((l) => l.id) as [string, string]
  const cleanup = async () => {
    await db.delete(crmLead).where(inArray(crmLead.id, [a, b]))
    await db.delete(user).where(eq(user.id, adminId))
  }
  return { db, appRouter, admin, adminId, a, b, cleanup }
}

integrationTest('Tarefas: só admin entra', async () => {
  const { appRouter } = await load()
  const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
  const pub = appRouter.createCaller(contextFor(crypto.randomUUID(), 'pub'))
  expect((await refusal(fan.houdiniCrmTasks.list({}))).code).toBe('FORBIDDEN')
  expect(
    (
      await refusal(
        pub.houdiniCrmTasks.create({
          leadId: crypto.randomUUID(),
          title: 'X'
        })
      )
    ).code
  ).toBe('FORBIDDEN')
  expect((await refusal(fan.houdiniCrmTasks.complete({ id: 'x' }))).code).toBe(
    'FORBIDDEN'
  )
})

integrationTest(
  'Tarefas: criar, editar, concluir, desfazer, filtrar e apagar',
  async () => {
    const { db, admin, a, b, cleanup } = await setup()
    try {
      const due = '2026-12-07T13:00:00.000Z'
      const { id } = await admin.houdiniCrmTasks.create({
        leadId: a,
        title: 'Ligar para a Márcia',
        type: 'Cold Call',
        priority: 'high',
        dueAt: due,
        description: ''
      })
      const other = await admin.houdiniCrmTasks.create({
        leadId: b,
        title: 'Mandar proposta',
        type: 'Follow-up'
      })

      const all = await admin.houdiniCrmTasks.list({ leadId: a })
      expect(all).toHaveLength(1)
      expect(all[0]).toMatchObject({
        id,
        type: 'Cold Call',
        priority: 'high',
        description: null,
        doneAt: null,
        createdByName: 'Admin das Tarefas',
        lead: {
          id: a,
          contactName: 'Márcia',
          phone: '(11) 98765-4321',
          email: 'marcia@boteco.invalid'
        }
      })
      expect(all[0]?.dueAt?.toISOString()).toBe(due)
      expect(
        (await admin.houdiniCrmTasks.list({ leadId: b }))[0]
      ).toMatchObject({ priority: 'medium', dueAt: null })

      // Lead que não existe é recusado.
      expect(
        (
          await refusal(
            admin.houdiniCrmTasks.create({
              leadId: crypto.randomUUID(),
              title: 'Nada'
            })
          )
        ).code
      ).toBe('NOT_FOUND')

      // Editar só o que mudou; o resto (prioridade, vencimento) fica.
      const edited = await admin.houdiniCrmTasks.update({
        id,
        title: 'Ligar para a Márcia de novo'
      })
      expect(edited.changed).toBe(true)
      const same = await admin.houdiniCrmTasks.update({ id, dueAt: due })
      expect(same.changed).toBe(false)
      const [row] = await admin.houdiniCrmTasks.list({ leadId: a })
      expect(row).toMatchObject({
        title: 'Ligar para a Márcia de novo',
        priority: 'high'
      })
      expect(row?.dueAt?.toISOString()).toBe(due)
      await admin.houdiniCrmTasks.update({ id, dueAt: null })
      expect((await admin.houdiniCrmTasks.list({ leadId: a }))[0]?.dueAt).toBe(
        null
      )

      // Concluir e desfazer; repetir não grava de novo.
      expect((await admin.houdiniCrmTasks.complete({ id })).changed).toBe(true)
      expect((await admin.houdiniCrmTasks.complete({ id })).changed).toBe(false)
      const done = await admin.houdiniCrmTasks.list({
        leadId: a,
        status: 'done'
      })
      expect(done.map((t) => t.id)).toEqual([id])
      expect(done[0]?.doneAt).toBeInstanceOf(Date)
      expect(
        await admin.houdiniCrmTasks.list({ leadId: a, status: 'open' })
      ).toHaveLength(0)
      await admin.houdiniCrmTasks.reopen({ id })
      expect(
        (await admin.houdiniCrmTasks.list({ leadId: a, status: 'open' }))[0]
          ?.doneAt
      ).toBeNull()

      // Filtro por tipo.
      const followUps = await admin.houdiniCrmTasks.list({ type: 'Follow-up' })
      expect(followUps.map((t) => t.id)).toContain(other.id)
      expect(followUps.map((t) => t.id)).not.toContain(id)

      // Tudo no Grimório, alvo `crm`.
      const logged = await db
        .select({ kind: adminAction.kind, targetType: adminAction.targetType })
        .from(adminAction)
        .where(eq(adminAction.targetId, id))
      expect(logged.every((l) => l.targetType === 'crm')).toBe(true)
      expect(logged.map((l) => l.kind).sort()).toEqual([
        'crm.task_complete',
        'crm.task_create',
        'crm.task_reopen',
        'crm.task_update',
        'crm.task_update'
      ])

      await admin.houdiniCrmTasks.delete({ id })
      expect((await refusal(admin.houdiniCrmTasks.complete({ id }))).code).toBe(
        'NOT_FOUND'
      )

      // Apagar o lead leva as tarefas dele.
      await db.delete(crmLead).where(eq(crmLead.id, b))
      const left = await db
        .select()
        .from(crmTask)
        .where(eq(crmTask.id, other.id))
      expect(left).toHaveLength(0)
    } finally {
      await cleanup()
    }
  }
)

integrationTest(
  'Tarefas: só data guarda o início do dia de Brasília',
  async () => {
    const { admin, a, cleanup } = await setup()
    try {
      // 23:30 de Brasília do dia 7 (02:30 UTC do dia 8) vira o dia 7.
      const { id } = await admin.houdiniCrmTasks.create({
        leadId: a,
        title: 'Passar no bar',
        dueAt: '2026-12-08T02:30:00.000Z',
        dueAllDay: true
      })
      const [row] = await admin.houdiniCrmTasks.list({ leadId: a })
      expect(row?.dueAllDay).toBe(true)
      expect(row?.dueAt?.toISOString()).toBe('2026-12-07T03:00:00.000Z')

      // Pôr hora tira o "dia todo"; voltar a ele trunca de novo.
      await admin.houdiniCrmTasks.update({
        id,
        dueAt: '2026-12-09T13:00:00.000Z',
        dueAllDay: false
      })
      const [timed] = await admin.houdiniCrmTasks.list({ leadId: a })
      expect(timed?.dueAllDay).toBe(false)
      expect(timed?.dueAt?.toISOString()).toBe('2026-12-09T13:00:00.000Z')
      await admin.houdiniCrmTasks.update({ id, dueAllDay: true })
      const [allDay] = await admin.houdiniCrmTasks.list({ leadId: a })
      expect(allDay?.dueAt?.toISOString()).toBe('2026-12-09T03:00:00.000Z')

      // Sem vencimento não há dia todo.
      await admin.houdiniCrmTasks.update({ id, dueAt: null })
      expect(
        (await admin.houdiniCrmTasks.list({ leadId: a }))[0]
      ).toMatchObject({
        dueAt: null,
        dueAllDay: false
      })
    } finally {
      await cleanup()
    }
  }
)
