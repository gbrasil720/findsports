import { expect, test } from 'bun:test'
import { and, eq, inArray, like } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { appConfig } from '@findsports_oficial/db/schema/config'
import { crmInteraction, crmLead } from '@findsports_oficial/db/schema/crm'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { CRM_CONFIG } from '../lib/crm/config'
import { contextFor, load, refusal, seedBar } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

async function adminCaller() {
  const { db, appRouter } = await load()
  const adminId = crypto.randomUUID()
  await db.insert(user).values({
    id: adminId,
    name: 'Admin do Comercial',
    email: `${adminId}@integration.invalid`,
    emailVerified: true,
    role: 'admin'
  })
  return {
    db,
    appRouter,
    adminId,
    admin: appRouter.createCaller(contextFor(adminId, 'admin'))
  }
}

integrationTest('Comercial: só admin entra', async () => {
  const { appRouter } = await load()
  const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
  const pub = appRouter.createCaller(contextFor(crypto.randomUUID(), 'pub'))
  expect((await refusal(fan.houdiniCrm.list({}))).code).toBe('FORBIDDEN')
  expect(
    (
      await refusal(
        pub.houdiniCrm.create({ companyName: 'X', contactName: 'Y' })
      )
    ).code
  ).toBe('FORBIDDEN')
  expect((await refusal(fan.houdiniCrm.config.get())).code).toBe('FORBIDDEN')
})

integrationTest(
  'Comercial: lead, etapa na linha do tempo, busca e bar ligado',
  async () => {
    const { db, admin, adminId } = await adminCaller()
    const seeded = await seedBar('pro', 'active', null)
    const tag = crypto.randomUUID().slice(0, 8)
    const created: string[] = []
    try {
      const { id } = await admin.houdiniCrm.create({
        companyName: `Boteco São João ${tag}`,
        contactName: 'Márcia Antônia',
        email: 'marcia@boteco.invalid',
        phone: '+55 (11) 98765-4321',
        neighborhood: 'Pinheiros',
        role: ''
      })
      created.push(id)

      const fresh = await admin.houdiniCrm.get({ id })
      expect(fresh).toMatchObject({
        status: 'lead',
        phoneDigits: '11987654321',
        role: null,
        source: 'manual',
        createdBy: adminId,
        createdByName: 'Admin do Comercial',
        bar: null
      })

      // Busca sem acento, sem caixa, e pelo telefone em dígitos.
      for (const q of [`sao joao ${tag}`, 'MARCIA ANTONIA', '98765-4321']) {
        const found = await admin.houdiniCrm.list({ q })
        expect(found.leads.map((l) => l.id)).toContain(id)
      }
      const tagged = await admin.houdiniCrm.list({ q: tag })
      expect(tagged.counts).toMatchObject({ all: 1, lead: 1, closed: 0 })

      // Troca de etapa grava a interação `stage` sozinha.
      await admin.houdiniCrm.update({ id, status: 'negotiation', notes: 'ok' })
      const again = await admin.houdiniCrm.update({ id, status: 'negotiation' })
      expect(again.changed).toBe(false)
      await admin.houdiniCrm.interactions.add({
        leadId: id,
        kind: 'call',
        body: 'Ligou, pediu proposta'
      })
      const timeline = await admin.houdiniCrm.interactions.list({ leadId: id })
      expect(timeline.map((i) => i.kind)).toEqual(['call', 'stage'])
      expect(timeline[1]).toMatchObject({
        fromStatus: 'lead',
        toStatus: 'negotiation',
        createdByName: 'Admin do Comercial'
      })
      const byStage = await admin.houdiniCrm.list({
        q: tag,
        status: 'negotiation'
      })
      expect(byStage.total).toBe(1)
      expect(byStage.leads[0]?.lastInteractionAt).toBeInstanceOf(Date)

      // Bar ligado: nome, plano e situação da assinatura.
      const bars = await admin.houdiniCrm.searchBars({ q: 'bar de integracao' })
      expect(bars.map((b) => b.id)).toContain(seeded.barId)
      await admin.houdiniCrm.linkBar({ id, barId: seeded.barId })
      expect((await admin.houdiniCrm.get({ id })).bar).toMatchObject({
        id: seeded.barId,
        name: 'Bar de integração',
        plan: 'pro',
        subscriptionStatus: 'active'
      })
      expect(
        (
          await refusal(
            admin.houdiniCrm.linkBar({ id, barId: crypto.randomUUID() })
          )
        ).code
      ).toBe('NOT_FOUND')
      await admin.houdiniCrm.unlinkBar({ id })
      expect((await admin.houdiniCrm.get({ id })).bar).toBeNull()

      const kinds = await db
        .select({ kind: adminAction.kind, targetType: adminAction.targetType })
        .from(adminAction)
        .where(eq(adminAction.targetId, id))
      expect(kinds.every((k) => k.targetType === 'crm')).toBe(true)
      expect(kinds.map((k) => k.kind).sort()).toEqual([
        'crm.interaction_add',
        'crm.lead_create',
        'crm.lead_update',
        'crm.lead_update',
        'crm.lead_update'
      ])

      // Apagar leva a linha do tempo junto.
      await admin.houdiniCrm.delete({ id })
      expect((await refusal(admin.houdiniCrm.get({ id }))).code).toBe(
        'NOT_FOUND'
      )
      const left = await db
        .select()
        .from(crmInteraction)
        .where(eq(crmInteraction.leadId, id))
      expect(left).toHaveLength(0)
      const [deleted] = await db
        .select({ kind: adminAction.kind })
        .from(adminAction)
        .where(
          and(
            eq(adminAction.targetId, id),
            eq(adminAction.kind, 'crm.lead_delete')
          )
        )
      expect(deleted).toBeDefined()
    } finally {
      if (created.length) {
        await db.delete(crmLead).where(inArray(crmLead.id, created))
      }
      await seeded.cleanup()
      await db.delete(user).where(eq(user.id, adminId))
    }
  }
)

integrationTest('Comercial: configuração com padrão', async () => {
  const { db, admin, adminId } = await adminCaller()
  await db.delete(appConfig).where(like(appConfig.key, 'crm.%'))
  try {
    const initial = await admin.houdiniCrm.config.get()
    expect(initial.values['crm.task_types']).toEqual(
      CRM_CONFIG['crm.task_types'].padrao
    )
    expect(initial.values['crm.goals'].weeklyCalls).toBe(80)
    expect(initial.values['crm.ics_token']).toBeNull()

    await admin.houdiniCrm.config.set({
      key: 'crm.task_types',
      value: ['Cold Call', 'Visita']
    })
    expect(
      (
        await refusal(
          admin.houdiniCrm.config.set({ key: 'crm.goals', value: { x: 1 } })
        )
      ).code
    ).toBe('BAD_REQUEST')
    // Reunião não sai das categorias: o Painel conta as reuniões por ela.
    expect(
      (
        await refusal(
          admin.houdiniCrm.config.set({
            key: 'crm.event_categories',
            value: ['Visita', 'Outros']
          })
        )
      ).message
    ).toContain('Reunião não sai')

    const { token } = await admin.houdiniCrm.config.newIcsToken()
    const after = await admin.houdiniCrm.config.get()
    expect(after.values['crm.task_types']).toEqual(['Cold Call', 'Visita'])
    // Os tipos padrão que saíram levaram o script; o de Cold Call fica.
    expect(Object.keys(after.values['crm.scripts'])).toEqual(['Cold Call'])
    expect(after.values['crm.ics_token']).toBe(token)
    expect(after.defaults['crm.task_types']).toEqual(
      CRM_CONFIG['crm.task_types'].padrao
    )

    const logged = await db
      .select()
      .from(adminAction)
      .where(eq(adminAction.actorId, adminId))
    expect(logged.map((l) => l.targetId).sort()).toEqual([
      'crm.ics_token',
      'crm.scripts',
      'crm.task_types'
    ])
    expect(logged.every((l) => l.kind === 'crm.config_set')).toBe(true)
    // O segredo do feed não vai ao Grimório.
    expect(JSON.stringify(logged)).not.toContain(token)
  } finally {
    await db.delete(appConfig).where(like(appConfig.key, 'crm.%'))
    await db.delete(user).where(eq(user.id, adminId))
  }
})

integrationTest(
  'Comercial: importar pula repetido por telefone, e-mail e empresa + contato',
  async () => {
    const { db, admin, adminId } = await adminCaller()
    const tag = crypto.randomUUID().slice(0, 8)
    const digits = `9${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    const base = {
      companyName: `Bar Antigo ${tag}`,
      contactName: 'Zé',
      phone: `11 ${digits}`,
      email: `ze-${tag}@antigo.invalid`
    }
    try {
      await admin.houdiniCrm.create(base)
      const leads = [
        // Mesmo telefone com +55 e máscara.
        {
          companyName: `Outro ${tag}`,
          contactName: 'A',
          phone: `+55 (11) ${digits.slice(0, 5)}-${digits.slice(5)}`
        },
        // Mesmo e-mail em maiúsculas.
        {
          companyName: `Outro 2 ${tag}`,
          contactName: 'B',
          email: base.email.toUpperCase()
        },
        // Mesma empresa + contato, com acento e caixa diferentes.
        { companyName: `BAR ANTIGO ${tag}`, contactName: 'ze' },
        {
          companyName: `Novo ${tag}`,
          contactName: 'Carla',
          status: 'closed' as const
        },
        // Repetido dentro do arquivo.
        { companyName: `novo ${tag}`, contactName: 'CARLA' }
      ]
      const preview = await admin.houdiniCrm.import({ leads, dryRun: true })
      expect(preview).toEqual({
        rows: ['db', 'db', 'db', 'new', 'file'],
        inserted: 0
      })
      expect((await admin.houdiniCrm.list({ q: tag })).total).toBe(1)

      const done = await admin.houdiniCrm.import({ leads, source: 'accorise' })
      expect(done.inserted).toBe(1)
      const found = await admin.houdiniCrm.list({ q: `novo ${tag}` })
      expect(found.leads).toHaveLength(1)
      const lead = await admin.houdiniCrm.get({ id: found.leads[0]?.id ?? '' })
      expect(lead).toMatchObject({ status: 'closed', source: 'accorise' })

      // De novo: tudo já existe.
      expect((await admin.houdiniCrm.import({ leads })).inserted).toBe(0)

      const logged = await db
        .select({ detail: adminAction.detail })
        .from(adminAction)
        .where(
          and(
            eq(adminAction.actorId, adminId),
            eq(adminAction.kind, 'crm.lead_import')
          )
        )
      expect(logged.map((l) => l.detail)).toEqual([
        { source: 'accorise', inserted: 1, duplicates: 4 }
      ])
    } finally {
      await db.delete(crmLead).where(like(crmLead.companyName, `%${tag}%`))
      await db.delete(user).where(eq(user.id, adminId))
    }
  }
)

integrationTest(
  'Comercial: lead sem contato, criado e importado só com a empresa',
  async () => {
    const { db, admin, adminId } = await adminCaller()
    const tag = crypto.randomUUID().slice(0, 8)
    try {
      const { id } = await admin.houdiniCrm.create({
        companyName: `Bar da Esquina ${tag}`,
        contactName: ''
      })
      expect((await admin.houdiniCrm.get({ id })).contactName).toBeNull()

      // Sem contato, empresa + contato não acha repetido: duas filiais com o
      // mesmo nome entram. Telefone segue valendo.
      const preview = await admin.houdiniCrm.import({
        leads: [
          { companyName: `Bar da Esquina ${tag}` },
          { companyName: `Bar da Esquina ${tag}`, phone: '11 3333-0000' },
          { companyName: `Outro ${tag}`, phone: '(11) 3333-0000' }
        ],
        source: 'accorise'
      })
      expect(preview).toEqual({ rows: ['new', 'new', 'file'], inserted: 2 })
      const imported = await admin.houdiniCrm.list({ q: tag })
      expect(imported.total).toBe(3)
      expect(imported.leads.every((l) => l.contactName === null)).toBe(true)

      // Preencher o contato depois e tirar de novo.
      await admin.houdiniCrm.update({ id, contactName: 'Rita' })
      expect((await admin.houdiniCrm.get({ id })).contactName).toBe('Rita')
      await admin.houdiniCrm.update({ id, contactName: '' })
      expect((await admin.houdiniCrm.get({ id })).contactName).toBeNull()
    } finally {
      await db.delete(crmLead).where(like(crmLead.companyName, `%${tag}%`))
      await db.delete(user).where(eq(user.id, adminId))
    }
  }
)
