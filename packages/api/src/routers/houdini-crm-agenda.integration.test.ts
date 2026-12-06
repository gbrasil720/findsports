import { expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { appConfig } from '@findsports_oficial/db/schema/config'
import { crmEvent, crmLead, crmTask } from '@findsports_oficial/db/schema/crm'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, refusal } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

const HOUR = 3_600_000

async function setup() {
  const { db, appRouter } = await load()
  const adminId = crypto.randomUUID()
  await db.insert(user).values({
    id: adminId,
    name: 'Admin da Agenda',
    email: `${adminId}@integration.invalid`,
    emailVerified: true,
    role: 'admin'
  })
  const [lead] = await db
    .insert(crmLead)
    .values({ companyName: 'Boteco da Agenda', contactName: 'Rita' })
    .returning({ id: crmLead.id })
  if (!lead) throw new Error('lead')
  const cleanup = async () => {
    await db.delete(crmEvent).where(eq(crmEvent.leadId, lead.id))
    await db.delete(crmLead).where(eq(crmLead.id, lead.id))
    await db.delete(user).where(eq(user.id, adminId))
  }
  return {
    db,
    appRouter,
    adminId,
    leadId: lead.id,
    admin: appRouter.createCaller(contextFor(adminId, 'admin')),
    cleanup
  }
}

integrationTest('Agenda: só admin entra', async () => {
  const { appRouter } = await load()
  const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
  const now = new Date()
  expect(
    (
      await refusal(
        fan.houdiniCrmAgenda.range({
          from: now.toISOString(),
          to: new Date(now.getTime() + HOUR).toISOString()
        })
      )
    ).code
  ).toBe('FORBIDDEN')
})

integrationTest(
  'Agenda: compromisso, tarefa no intervalo, concluir e Grimório',
  async () => {
    const { db, admin, leadId, adminId, cleanup } = await setup()
    try {
      const start = new Date('2031-03-10T13:00:00.000Z')
      const created = await admin.houdiniCrmAgenda.create({
        title: 'Reunião com a Rita',
        location: 'Rua Augusta, 10',
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + HOUR).toISOString(),
        category: 'Reunião',
        color: 'green',
        leadId,
        description: ''
      })
      const [task] = await db
        .insert(crmTask)
        .values({
          leadId,
          title: 'Ligar para a Rita',
          dueAt: new Date('2031-03-11T15:00:00.000Z')
        })
        .returning({ id: crmTask.id })
      if (!task) throw new Error('task')

      // O fim tem de vir depois do início; lead que não existe não entra.
      expect(
        (
          await refusal(
            admin.houdiniCrmAgenda.create({
              title: 'X',
              startsAt: start.toISOString(),
              endsAt: start.toISOString()
            })
          )
        ).code
      ).toBe('BAD_REQUEST')
      expect(
        (
          await refusal(
            admin.houdiniCrmAgenda.create({
              title: 'X',
              startsAt: start.toISOString(),
              endsAt: new Date(start.getTime() + HOUR).toISOString(),
              leadId: crypto.randomUUID()
            })
          )
        ).code
      ).toBe('NOT_FOUND')

      const week = await admin.houdiniCrmAgenda.range({
        from: '2031-03-09T03:00:00.000Z',
        to: '2031-03-16T03:00:00.000Z'
      })
      expect(week.events.find((e) => e.id === created.id)).toMatchObject({
        title: 'Reunião com a Rita',
        leadName: 'Boteco da Agenda',
        description: null,
        color: 'green'
      })
      expect(week.tasks.find((t) => t.id === task.id)).toMatchObject({
        leadName: 'Boteco da Agenda',
        doneAt: null
      })
      // Fora do intervalo não vem.
      const before = await admin.houdiniCrmAgenda.range({
        from: '2031-03-01T03:00:00.000Z',
        to: '2031-03-10T13:00:00.000Z'
      })
      expect(before.events.map((e) => e.id)).not.toContain(created.id)
      expect(before.tasks.map((t) => t.id)).not.toContain(task.id)

      await admin.houdiniCrmAgenda.update({
        id: created.id,
        title: 'Reunião com a Rita e o sócio',
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 2 * HOUR).toISOString(),
        color: 'blue'
      })
      await admin.houdiniCrmAgenda.setTaskDone({ id: task.id, done: true })
      await admin.houdiniCrmAgenda.setTaskDone({ id: task.id, done: true })
      const after = await admin.houdiniCrmAgenda.range({
        from: '2031-03-09T03:00:00.000Z',
        to: '2031-03-16T03:00:00.000Z'
      })
      expect(after.events.find((e) => e.id === created.id)).toMatchObject({
        title: 'Reunião com a Rita e o sócio',
        leadName: null,
        color: 'blue'
      })
      expect(after.tasks.find((t) => t.id === task.id)?.doneAt).toBeInstanceOf(
        Date
      )

      await admin.houdiniCrmAgenda.delete({ id: created.id })
      expect(
        (await refusal(admin.houdiniCrmAgenda.delete({ id: created.id }))).code
      ).toBe('NOT_FOUND')

      const kinds = await db
        .select({ kind: adminAction.kind, targetType: adminAction.targetType })
        .from(adminAction)
        .where(eq(adminAction.actorId, adminId))
      expect(kinds.every((k) => k.targetType === 'crm')).toBe(true)
      expect(kinds.map((k) => k.kind).sort()).toEqual([
        'crm.event_create',
        'crm.event_delete',
        'crm.event_update',
        'crm.task_complete'
      ])
    } finally {
      await cleanup()
    }
  }
)

integrationTest('Agenda: feed ICS só com o token certo', async () => {
  const { db, admin, leadId, cleanup } = await setup()
  const { agendaIcsResponse } = await import('../lib/crm/agenda')
  const url = (token?: string) =>
    new Request(
      `https://www.onside.sh/api/houdini/agenda.ics${token === undefined ? '' : `?token=${token}`}`
    )
  try {
    await db.delete(appConfig).where(eq(appConfig.key, 'crm.ics_token'))
    // Sem feed gerado, nem token vazio nem qualquer token entra.
    expect((await agendaIcsResponse(url())).status).toBe(404)
    expect((await agendaIcsResponse(url('x'.repeat(64)))).status).toBe(404)

    const { token } = await admin.houdiniCrm.config.newIcsToken()
    const now = new Date()
    const soon = new Date(now.getTime() + 24 * HOUR)
    const old = new Date(now.getTime() - 40 * 24 * HOUR)
    const recent = await admin.houdiniCrmAgenda.create({
      title: 'Visita, Boteco; teste',
      startsAt: soon.toISOString(),
      endsAt: new Date(soon.getTime() + HOUR).toISOString(),
      leadId
    })
    const stale = await admin.houdiniCrmAgenda.create({
      title: 'Visita antiga',
      startsAt: old.toISOString(),
      endsAt: new Date(old.getTime() + HOUR).toISOString(),
      leadId
    })
    await db.insert(crmTask).values({
      leadId,
      title: 'Mandar proposta',
      dueAt: soon
    })

    expect((await agendaIcsResponse(url(`${token.slice(1)}0`))).status).toBe(
      404
    )
    const ok = await agendaIcsResponse(url(token))
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8')
    const body = await ok.text()
    expect(body).toContain('X-WR-CALNAME:Onside Comercial')
    expect(body).toContain(`UID:crm-event-${recent.id}@onside.sh`)
    expect(body).not.toContain(stale.id)
    expect(body).toContain('SUMMARY:Visita\\, Boteco\\; teste')
    expect(body).toContain('SUMMARY:Tarefa: Mandar proposta')
    expect(body).toContain('Lead: Boteco da Agenda')
    expect(body).toMatch(/DTSTART:\d{8}T\d{6}Z/)

    // Trocar o link derruba o antigo.
    await admin.houdiniCrm.config.newIcsToken()
    expect((await agendaIcsResponse(url(token))).status).toBe(404)
  } finally {
    await db.delete(appConfig).where(eq(appConfig.key, 'crm.ics_token'))
    await db.delete(crmTask).where(inArray(crmTask.leadId, [leadId]))
    await cleanup()
  }
})
