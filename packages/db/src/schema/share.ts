import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bar, event } from './platform'

/**
 * O link curto de um cartão de compartilhar (`/j/<id>`): o jogo, quem
 * mandou e as escolhas do cartão, para a prévia do WhatsApp sair igual ao
 * cartão que a pessoa montou. `opens` conta as aberturas do link (robô de
 * prévia não conta): é o "abriram seu link" de Hoje.
 */
export const shareLink = pgTable(
  'share_link',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    role: text('role', { enum: ['bar', 'fan'] }).notNull(),
    kind: text('kind', { enum: ['jogo', 'bar', 'oferta'] }).notNull(),
    palette: text('palette', { enum: ['noite', 'dia', 'foto'] }).notNull(),
    font: text('font', { enum: ['anton', 'archivo', 'mono'] }).notNull(),
    call: smallint('call').notNull().default(0),
    photoId: text('photo_id'),
    showGoing: boolean('show_going').notNull().default(true),
    opens: integer('opens').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull()
  },
  (table) => [
    index('share_link_bar_created_idx').on(table.barId, table.createdAt),
    index('share_link_user_event_idx').on(table.userId, table.eventId),
    // A cascata de quem apaga um jogo procura por ele.
    index('share_link_event_idx').on(table.eventId),
    check('share_link_role', sql`${table.role} in ('bar', 'fan')`),
    check('share_link_kind', sql`${table.kind} in ('jogo', 'bar', 'oferta')`),
    check(
      'share_link_palette',
      sql`${table.palette} in ('noite', 'dia', 'foto')`
    ),
    check('share_link_font', sql`${table.font} in ('anton', 'archivo', 'mono')`)
  ]
)
