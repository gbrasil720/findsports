import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bar } from './platform'

/**
 * Comercial do Houdini (`docs/houdini-comercial.md`): o CRM que substitui o
 * Accorise. Tudo é do time; `created_by` só mostra quem fez.
 */

export const CRM_LEAD_STATUSES = [
  'lead',
  'cold_call',
  'negotiation',
  'follow_up',
  'closed',
  'lost'
] as const

export const crmLeadStatusEnum = pgEnum('crm_lead_status', CRM_LEAD_STATUSES)

export const CRM_INTERACTION_KINDS = [
  'note',
  'call',
  'email',
  'meeting',
  'stage'
] as const

export const crmLead = pgTable(
  'crm_lead',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    companyName: text('company_name').notNull(),
    /** Nulo: o lead só tem a empresa (os do Accorise guardavam o bairro aqui). */
    contactName: text('contact_name'),
    role: text('role'),
    email: text('email'),
    phone: text('phone'),
    /** Só os dígitos do telefone, para achar repetido no importador. */
    phoneDigits: text('phone_digits'),
    status: crmLeadStatusEnum('status').default('lead').notNull(),
    notes: text('notes'),
    neighborhood: text('neighborhood'),
    city: text('city'),
    barId: text('bar_id').references(() => bar.id, { onDelete: 'set null' }),
    source: text('source', { enum: ['manual', 'import', 'accorise'] })
      .default('manual')
      .notNull(),
    lastInteractionAt: timestamp('last_interaction_at'),
    createdBy: text('created_by').references(() => user.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull()
  },
  (table) => [
    index('crm_lead_status_idx').on(table.status),
    index('crm_lead_phone_digits_idx').on(table.phoneDigits),
    index('crm_lead_email_idx').on(sql`lower(${table.email})`),
    index('crm_lead_bar_id_idx').on(table.barId)
  ]
)

export const crmInteraction = pgTable(
  'crm_interaction',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    leadId: text('lead_id')
      .notNull()
      .references(() => crmLead.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CRM_INTERACTION_KINDS }).notNull(),
    body: text('body'),
    /** Só em `stage`: a etapa de antes e a de depois. */
    fromStatus: crmLeadStatusEnum('from_status'),
    toStatus: crmLeadStatusEnum('to_status'),
    createdBy: text('created_by').references(() => user.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('crm_interaction_lead_idx').on(table.leadId, table.createdAt)
  ]
)

export const crmTask = pgTable(
  'crm_task',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    leadId: text('lead_id')
      .notNull()
      .references(() => crmLead.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** Um dos tipos de `crm.task_types` (texto livre: o time cria tipos). */
    type: text('type'),
    priority: text('priority', { enum: ['low', 'medium', 'high'] })
      .default('medium')
      .notNull(),
    dueAt: timestamp('due_at'),
    /** Só data: `due_at` é o início do dia de Brasília e vence no fim dele. */
    dueAllDay: boolean('due_all_day').default(false).notNull(),
    description: text('description'),
    doneAt: timestamp('done_at'),
    createdBy: text('created_by').references(() => user.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull()
  },
  (table) => [
    index('crm_task_lead_idx').on(table.leadId),
    index('crm_task_due_at_idx').on(table.dueAt)
  ]
)

export const crmEvent = pgTable(
  'crm_event',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    leadId: text('lead_id').references(() => crmLead.id, {
      onDelete: 'set null'
    }),
    title: text('title').notNull(),
    description: text('description'),
    location: text('location'),
    startsAt: timestamp('starts_at').notNull(),
    endsAt: timestamp('ends_at').notNull(),
    category: text('category'),
    color: text('color'),
    createdBy: text('created_by').references(() => user.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull()
  },
  (table) => [
    index('crm_event_starts_at_idx').on(table.startsAt),
    check(
      'crm_event_ends_after_starts',
      sql`${table.endsAt} > ${table.startsAt}`
    )
  ]
)

export const crmCallSession = pgTable(
  'crm_call_session',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    startedAt: timestamp('started_at').notNull(),
    durationSeconds: integer('duration_seconds').notNull(),
    calls: integer('calls').notNull(),
    createdBy: text('created_by').references(() => user.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [index('crm_call_session_started_at_idx').on(table.startedAt)]
)
