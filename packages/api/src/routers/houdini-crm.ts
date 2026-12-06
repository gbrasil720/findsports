import { and, asc, db, desc, eq, type SQL, sql } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  CRM_LEAD_STATUSES,
  crmInteraction,
  crmLead
} from '@findsports_oficial/db/schema/crm'
import { bar, subscription } from '@findsports_oficial/db/schema/platform'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import {
  CRM_CONFIG,
  newIcsToken,
  pruneScripts,
  readCrmConfig,
  validateCrmConfig,
  writeCrmConfig
} from '../lib/crm/config'
import { duplicateKeys, MEETING_CATEGORY, phoneDigits } from '../lib/crm/text'
import { escapeLike } from '../lib/escape-like'

/*
 * Comercial do Houdini (`docs/houdini-comercial.md`): leads, a linha do tempo
 * de cada um, o bar da Onside ligado e a configuração `crm.*`. Toda escrita
 * vai ao Grimório com `targetType` `crm`.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Actor = { id: string; name: string }

const statusSchema = z.enum(CRM_LEAD_STATUSES)
const idInput = z.object({ id: z.string().min(1).max(255) })

/** Texto opcional: vazio vira `null`. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

const leadFields = {
  companyName: z.string().trim().min(1).max(200),
  /** Opcional: os do Accorise têm só a empresa. */
  contactName: optText(200),
  role: optText(120),
  email: optText(254),
  phone: optText(40),
  notes: optText(5000),
  neighborhood: optText(120),
  city: optText(120)
}

const LEAD_COLUMNS = {
  companyName: crmLead.companyName,
  contactName: crmLead.contactName,
  role: crmLead.role,
  email: crmLead.email,
  phone: crmLead.phone,
  notes: crmLead.notes,
  neighborhood: crmLead.neighborhood,
  city: crmLead.city,
  status: crmLead.status,
  barId: crmLead.barId
}

const SORTS = {
  contact: crmLead.contactName,
  company: crmLead.companyName,
  status: crmLead.status,
  lastInteraction: crmLead.lastInteractionAt
} as const

/** Empresa, contato, e-mail e telefone, sem acento nem caixa. */
function searchFilter(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const text = sql`search_normalize(concat_ws(' ', ${crmLead.companyName}, ${crmLead.contactName}, ${crmLead.email}, ${crmLead.phone})) LIKE '%' || search_normalize(${escapeLike(q)}) || '%' ESCAPE '\\'`
  const digits = q.replace(/\D/g, '')
  return digits.length >= 4
    ? sql`(${text} OR ${crmLead.phoneDigits} LIKE ${`%${digits}%`})`
    : text
}

function action(
  tx: Tx,
  actor: Actor,
  kind: Parameters<typeof recordAdminAction>[0]['kind'],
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

const leadLabel = (l: { companyName: string; contactName: string | null }) =>
  l.contactName ? `${l.companyName} · ${l.contactName}` : l.companyName

async function lockLead(tx: Tx, id: string) {
  const [lead] = await tx
    .select()
    .from(crmLead)
    .where(eq(crmLead.id, id))
    .for('update')
  if (!lead) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Lead não encontrado.' })
  }
  return lead
}

/**
 * Grava os campos que mudaram, a troca de etapa na linha do tempo e o
 * Grimório, tudo na mesma transação.
 */
async function applyLeadChange(
  actor: Actor,
  id: string,
  patch: Partial<typeof crmLead.$inferInsert>
) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, id)
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    for (const key of Object.keys(
      LEAD_COLUMNS
    ) as (keyof typeof LEAD_COLUMNS)[]) {
      if (key in patch && patch[key] !== lead[key]) {
        before[key] = lead[key]
        after[key] = patch[key]
      }
    }
    if (!Object.keys(after).length) return { id, changed: false }

    const now = new Date()
    const stageChanged = 'status' in after
    await tx
      .update(crmLead)
      .set({
        ...after,
        ...('phone' in after ? { phoneDigits: phoneDigits(patch.phone) } : {}),
        ...(stageChanged ? { lastInteractionAt: now } : {}),
        updatedAt: now
      })
      .where(eq(crmLead.id, id))
    if (stageChanged) {
      await tx.insert(crmInteraction).values({
        leadId: id,
        kind: 'stage',
        fromStatus: lead.status,
        toStatus: patch.status,
        createdBy: actor.id,
        createdAt: now
      })
    }
    await action(
      tx,
      actor,
      'crm.lead_update',
      { id, label: leadLabel({ ...lead, ...after }) },
      { before, after }
    )
    return { id, changed: true }
  })
}

const actorOf = (ctx: { session: { user: { id: string; name: string } } }) => ({
  id: ctx.session.user.id,
  name: ctx.session.user.name
})

export const houdiniCrmRouter = router({
  list: adminProcedure
    .input(
      z.object({
        status: statusSchema.optional(),
        q: z.string().trim().max(120).optional(),
        sort: z
          .enum(['contact', 'company', 'status', 'lastInteraction'])
          .default('lastInteraction'),
        dir: z.enum(['asc', 'desc']).default('desc'),
        // São centenas: a lista vem inteira, até o teto.
        limit: z.number().int().min(1).max(2000).default(1000)
      })
    )
    .query(async ({ input }) => {
      const search = searchFilter(input.q)
      const column = SORTS[input.sort]
      const order = input.dir === 'asc' ? asc(column) : desc(column)
      const [leads, byStatus] = await Promise.all([
        db
          .select({
            id: crmLead.id,
            companyName: crmLead.companyName,
            contactName: crmLead.contactName,
            email: crmLead.email,
            phone: crmLead.phone,
            status: crmLead.status,
            neighborhood: crmLead.neighborhood,
            city: crmLead.city,
            barId: crmLead.barId,
            lastInteractionAt: crmLead.lastInteractionAt,
            createdAt: crmLead.createdAt
          })
          .from(crmLead)
          .where(
            and(
              search,
              input.status ? eq(crmLead.status, input.status) : undefined
            )
          )
          .orderBy(sql`${order} NULLS LAST`, asc(crmLead.id))
          .limit(input.limit),
        db
          .select({ status: crmLead.status, n: sql<number>`count(*)::int` })
          .from(crmLead)
          .where(search)
          .groupBy(crmLead.status)
      ])
      const counts = Object.fromEntries(
        CRM_LEAD_STATUSES.map((s) => [
          s,
          byStatus.find((r) => r.status === s)?.n ?? 0
        ])
      ) as Record<(typeof CRM_LEAD_STATUSES)[number], number>
      const all = byStatus.reduce((sum, r) => sum + r.n, 0)
      return {
        leads,
        counts: { all, ...counts },
        total: input.status ? counts[input.status] : all
      }
    }),

  get: adminProcedure.input(idInput).query(async ({ input }) => {
    const [row] = await db
      .select({
        lead: crmLead,
        createdByName: user.name,
        bar: {
          id: bar.id,
          name: bar.name,
          isActive: bar.isActive,
          neighborhood: bar.neighborhood,
          city: bar.city
        },
        plan: subscription.plan,
        subscriptionStatus: subscription.status
      })
      .from(crmLead)
      .leftJoin(user, eq(user.id, crmLead.createdBy))
      .leftJoin(bar, eq(bar.id, crmLead.barId))
      .leftJoin(subscription, eq(subscription.barId, bar.id))
      .where(eq(crmLead.id, input.id))
    if (!row) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Lead não encontrado.'
      })
    }
    return {
      ...row.lead,
      createdByName: row.createdByName,
      bar: row.bar
        ? {
            ...row.bar,
            plan: row.plan,
            subscriptionStatus: row.subscriptionStatus
          }
        : null
    }
  }),

  create: adminProcedure
    .input(z.object({ ...leadFields, status: statusSchema.default('lead') }))
    .mutation(async ({ ctx, input }) => {
      const actor = actorOf(ctx)
      return db.transaction(async (tx) => {
        const [lead] = await tx
          .insert(crmLead)
          .values({
            ...input,
            phoneDigits: phoneDigits(input.phone),
            createdBy: actor.id
          })
          .returning({ id: crmLead.id })
        if (!lead) throw new Error('lead não criado')
        await action(
          tx,
          actor,
          'crm.lead_create',
          { id: lead.id, label: leadLabel(input) },
          { after: input }
        )
        return { id: lead.id }
      })
    }),

  update: adminProcedure
    .input(
      z.object({
        id: idInput.shape.id,
        ...z.object(leadFields).partial().shape,
        status: statusSchema.optional()
      })
    )
    .mutation(({ ctx, input }) => {
      const { id, ...patch } = input
      // `undefined` = não mexe; o `optText` já trocou vazio por `null`.
      const defined = Object.fromEntries(
        Object.entries(patch).filter(([, v]) => v !== undefined)
      )
      return applyLeadChange(actorOf(ctx), id, defined)
    }),

  delete: adminProcedure.input(idInput).mutation(({ ctx, input }) =>
    db.transaction(async (tx) => {
      const lead = await lockLead(tx, input.id)
      await tx.delete(crmLead).where(eq(crmLead.id, input.id))
      await action(
        tx,
        actorOf(ctx),
        'crm.lead_delete',
        { id: lead.id, label: leadLabel(lead) },
        {
          before: {
            companyName: lead.companyName,
            contactName: lead.contactName,
            status: lead.status
          }
        }
      )
      return { id: lead.id }
    })
  ),

  /**
   * Planilha: a prévia (`dryRun`) diz o que entra e o que é repetido, contra
   * o banco e dentro do próprio arquivo, pela `duplicateKeys`; sem `dryRun`
   * grava os novos numa transação e conta no Grimório.
   */
  import: adminProcedure
    .input(
      z.object({
        leads: z
          .array(
            z.object({ ...leadFields, status: statusSchema.default('lead') })
          )
          .min(1)
          .max(2000),
        source: z.enum(['import', 'accorise']).default('import'),
        dryRun: z.boolean().default(false)
      })
    )
    .mutation(async ({ ctx, input }) => {
      const actor = actorOf(ctx)
      const run = async (tx: Tx | typeof db) => {
        // ponytail: lê a base inteira (centenas de leads) para a mesma regra
        // do JS valer dos dois lados; com dezenas de milhares, filtrar no banco.
        const existing = await tx
          .select({
            companyName: crmLead.companyName,
            contactName: crmLead.contactName,
            email: crmLead.email,
            phone: crmLead.phoneDigits
          })
          .from(crmLead)
        const known = new Set(existing.flatMap((l) => duplicateKeys(l)))
        const seen = new Set<string>()
        const rows = input.leads.map((lead) => {
          const keys = duplicateKeys(lead)
          if (keys.some((k) => known.has(k))) return 'db' as const
          if (keys.some((k) => seen.has(k))) return 'file' as const
          for (const k of keys) seen.add(k)
          return 'new' as const
        })
        const fresh = input.leads.filter((_, i) => rows[i] === 'new')
        if (!input.dryRun && fresh.length) {
          await tx.insert(crmLead).values(
            fresh.map((lead) => ({
              ...lead,
              phoneDigits: phoneDigits(lead.phone),
              source: input.source,
              createdBy: actor.id
            }))
          )
          await action(
            tx as Tx,
            actor,
            'crm.lead_import',
            {
              id: 'lead_import',
              label: `${fresh.length} ${fresh.length === 1 ? 'cliente' : 'clientes'}`
            },
            {
              detail: {
                source: input.source,
                inserted: fresh.length,
                duplicates: rows.length - fresh.length
              }
            }
          )
        }
        return { rows, inserted: input.dryRun ? 0 : fresh.length }
      }
      if (input.dryRun) return run(db)
      return db.transaction(async (tx) => {
        // Duas importações ao mesmo tempo não cadastram o mesmo cliente duas vezes.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext('crm_lead_import'))`
        )
        return run(tx)
      })
    }),

  searchBars: adminProcedure
    .input(z.object({ q: z.string().trim().min(1).max(120) }))
    .query(({ input }) =>
      db
        .select({
          id: bar.id,
          name: bar.name,
          neighborhood: bar.neighborhood,
          city: bar.city,
          isActive: bar.isActive,
          plan: subscription.plan,
          subscriptionStatus: subscription.status
        })
        .from(bar)
        .leftJoin(subscription, eq(subscription.barId, bar.id))
        .where(
          sql`search_normalize(${bar.name}) LIKE '%' || search_normalize(${escapeLike(input.q)}) || '%' ESCAPE '\\'`
        )
        .orderBy(desc(bar.isActive), asc(bar.name))
        .limit(10)
    ),

  linkBar: adminProcedure
    .input(
      z.object({ id: idInput.shape.id, barId: z.string().min(1).max(255) })
    )
    .mutation(async ({ ctx, input }) => {
      const [found] = await db
        .select({ id: bar.id })
        .from(bar)
        .where(eq(bar.id, input.barId))
      if (!found) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Bar não encontrado.'
        })
      }
      return applyLeadChange(actorOf(ctx), input.id, { barId: input.barId })
    }),

  unlinkBar: adminProcedure
    .input(idInput)
    .mutation(({ ctx, input }) =>
      applyLeadChange(actorOf(ctx), input.id, { barId: null })
    ),

  interactions: router({
    list: adminProcedure
      .input(z.object({ leadId: idInput.shape.id }))
      .query(({ input }) =>
        db
          .select({
            id: crmInteraction.id,
            kind: crmInteraction.kind,
            body: crmInteraction.body,
            fromStatus: crmInteraction.fromStatus,
            toStatus: crmInteraction.toStatus,
            createdAt: crmInteraction.createdAt,
            createdByName: user.name
          })
          .from(crmInteraction)
          .leftJoin(user, eq(user.id, crmInteraction.createdBy))
          .where(eq(crmInteraction.leadId, input.leadId))
          .orderBy(desc(crmInteraction.createdAt), desc(crmInteraction.id))
      ),

    add: adminProcedure
      .input(
        z.object({
          leadId: idInput.shape.id,
          kind: z.enum(['note', 'call', 'email', 'meeting']),
          body: z.string().trim().min(1).max(5000)
        })
      )
      .mutation(async ({ ctx, input }) => {
        const actor = actorOf(ctx)
        return db.transaction(async (tx) => {
          const lead = await lockLead(tx, input.leadId)
          const now = new Date()
          const [row] = await tx
            .insert(crmInteraction)
            .values({ ...input, createdBy: actor.id, createdAt: now })
            .returning({ id: crmInteraction.id })
          await tx
            .update(crmLead)
            .set({ lastInteractionAt: now })
            .where(eq(crmLead.id, lead.id))
          await action(
            tx,
            actor,
            'crm.interaction_add',
            { id: lead.id, label: leadLabel(lead) },
            { detail: { kind: input.kind } }
          )
          return { id: row?.id as string }
        })
      })
  }),

  config: router({
    /** Os valores (padrão no que não está gravado) e os padrões, para "Restaurar". */
    get: adminProcedure.query(async () => ({
      values: await readCrmConfig(),
      defaults: {
        'crm.task_types': CRM_CONFIG['crm.task_types'].padrao,
        'crm.scripts': CRM_CONFIG['crm.scripts'].padrao,
        'crm.event_categories': CRM_CONFIG['crm.event_categories'].padrao,
        'crm.goals': CRM_CONFIG['crm.goals'].padrao,
        'crm.tax_rate': CRM_CONFIG['crm.tax_rate'].padrao
      }
    })),

    /** O token do ICS não passa aqui: só `newIcsToken`, gerado no servidor. */
    set: adminProcedure
      .input(
        z.object({
          key: z.enum([
            'crm.task_types',
            'crm.scripts',
            'crm.event_categories',
            'crm.goals',
            'crm.tax_rate'
          ]),
          value: z.unknown()
        })
      )
      .mutation(async ({ ctx, input }) => {
        const valid = validateCrmConfig(input.key, input.value)
        if (!valid.ok) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: valid.erro })
        }
        if (
          input.key === 'crm.event_categories' &&
          !(valid.value as string[]).includes(MEETING_CATEGORY)
        ) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${MEETING_CATEGORY} não sai: o Painel conta as reuniões agendadas por ela.`
          })
        }
        const actor = actorOf(ctx)
        const config = await readCrmConfig()
        const before = config[input.key]
        // Tipo de tarefa removido leva o script dele; as tarefas ficam com o texto.
        const scripts =
          input.key === 'crm.task_types'
            ? pruneScripts(config['crm.scripts'], valid.value as string[])
            : null
        await db.transaction(async (tx) => {
          await writeCrmConfig(input.key, valid.value, actor.id, tx)
          await action(
            tx,
            actor,
            'crm.config_set',
            { id: input.key, label: input.key },
            { before: { value: before }, after: { value: valid.value } }
          )
          if (scripts) {
            await writeCrmConfig('crm.scripts', scripts, actor.id, tx)
            await action(
              tx,
              actor,
              'crm.config_set',
              { id: 'crm.scripts', label: 'crm.scripts' },
              {
                before: { value: config['crm.scripts'] },
                after: { value: scripts }
              }
            )
          }
        })
        return { key: input.key, value: valid.value }
      }),

    /** Troca o segredo do feed: o link antigo para de valer na hora. */
    newIcsToken: adminProcedure.mutation(async ({ ctx }) => {
      const actor = actorOf(ctx)
      const token = newIcsToken()
      await db.transaction(async (tx) => {
        await writeCrmConfig('crm.ics_token', token, actor.id, tx)
        // O segredo não vai ao Grimório: só que foi trocado.
        await action(
          tx,
          actor,
          'crm.config_set',
          { id: 'crm.ics_token', label: 'crm.ics_token' },
          { detail: { rotated: true } }
        )
      })
      return { token }
    })
  })
})
