import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { user } from './auth'

/**
 * De onde veio quem se cadastrou pelo web (`signup-origin.ts`): as etiquetas
 * UTM do último link de anúncio que a pessoa abriu antes do cadastro. Só quem
 * chegou por um link com UTM tem linha. Sai com a conta.
 */
export const signupOrigin = pgTable('signup_origin', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  source: text('source'),
  medium: text('medium'),
  campaign: text('campaign'),
  landingPath: text('landing_path').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull()
})

/**
 * Os números que a Meta (ou outro canal) mostra de uma campanha, copiados à
 * mão no Houdini: a Onside não lê a API de anúncios. A chave é o
 * `utm_campaign` do link.
 */
export const adCampaign = pgTable('ad_campaign', {
  campaign: text('campaign').primaryKey(),
  spendCents: integer('spend_cents').notNull().default(0),
  impressions: integer('impressions').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedBy: text('updated_by')
})
