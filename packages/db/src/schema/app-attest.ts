import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Chave do App Attest de cada instalação do app iOS. Nasce no registro
 * (`/api/auth/app-attest/register`, atestação conferida com a Apple) e guarda
 * o contador da última asserção: cada login do app assina com ela e o número
 * tem de subir, então asserção repetida não passa. Sem FK para `user`: o
 * aparelho registra antes de ter conta.
 */
export const appAttestKey = pgTable('app_attest_key', {
  keyId: text('key_id').primaryKey(),
  publicKey: text('public_key').notNull(),
  signCount: integer('sign_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull()
})
