import { relations, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import type { OnboardingProgress } from '../onboarding-steps'

export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    // Cliente no Stripe. Nome e escrita são do plugin `@better-auth/stripe`.
    stripeCustomerId: text('stripe_customer_id').unique(),
    role: text('role', { enum: ['fan', 'pub', 'admin'] })
      .notNull()
      .default('fan'),
    onboardingCompleted: boolean('onboarding_completed')
      .default(false)
      .notNull(),
    searchRadiusKm: integer('search_radius_km').default(3).notNull(),
    // WEB-319: cidade que o torcedor informou e a sede dela, centro da busca
    // quando o navegador não dá a localização. Anuláveis: conta anterior ao
    // campo não tem cidade. Ficam fora dos `additionalFields` do better-auth de
    // propósito — quem lê e grava é o tRPC (`pubs.getMyCity`), não a sessão.
    searchCityName: text('search_city_name'),
    searchCityUf: text('search_city_uf'),
    searchCityLat: doublePrecision('search_city_lat'),
    searchCityLng: doublePrecision('search_city_lng'),
    twoFactorEnabled: boolean('two_factor_enabled').default(false).notNull(),
    // Amigos (S1 do design do app, 21/10/2026). `@usuário` e código de amigo
    // ("GB-4821", o do QR) nascem no primeiro uso dos amigos
    // (`ensureSocialIdentity`, `packages/api/src/lib/friends.ts`); conta que
    // nunca abriu os amigos fica sem. Fora dos `additionalFields` do better-auth:
    // quem lê e grava é o tRPC.
    username: text('username').unique(),
    friendCode: text('friend_code').unique(),
    // Privacidade (11i): quem vê os bares validados e os jogos marcados, e quem
    // pode mandar pedido de amizade.
    activityVisibility: text('activity_visibility', {
      enum: ['everyone', 'friends', 'nobody']
    })
      .default('friends')
      .notNull(),
    friendRequestsFrom: text('friend_requests_from', {
      enum: ['everyone', 'friends_of_friends', 'nobody']
    })
      .default('everyone')
      .notNull(),
    // "Aparecer no ranking global" (Privacidade, 27c; WEB-465): nome, `@` e
    // número na lista da cidade. Nasce desligado; quem tem "Ninguém" em
    // `activityVisibility` fica de fora mesmo ligado.
    rankingGlobal: boolean('ranking_global').default(false).notNull(),
    // "Me encontrar pelo e-mail" (Privacidade; dono, 16/11/2026): quem tem seu
    // e-mail na agenda te acha em Contatos (`friends.matchContacts`). Nasce
    // ligado; vale junto com `friendRequestsFrom` = 'everyone'.
    findableByEmail: boolean('findable_by_email').default(true).notNull(),
    // Onde o onboarding parou (Houdini, Pessoas): o passo atual e os pulados,
    // gravados a cada avanço por `onboarding.saveProgress`. Sem o que foi
    // digitado. Nula em quem nunca abriu o onboarding depois da coluna.
    onboardingProgress: jsonb(
      'onboarding_progress'
    ).$type<OnboardingProgress>(),
    // better-auth admin plugin fields
    banned: boolean('banned').default(false),
    banReason: text('ban_reason'),
    banExpires: timestamp('ban_expires'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  (table) => [
    // Gravado já em minúsculas: a unicidade vale sem olhar a caixa.
    check('user_username_format', sql`${table.username} ~ '^[a-z0-9._]{3,20}$'`)
  ]
)

/**
 * Estado que o plugin `@better-auth/stripe` guarda da assinatura no Stripe
 * (WEB-31). Quem escreve aqui é só o plugin: é por esta tabela que ele sabe
 * se o dono já tem assinatura viva antes de abrir outro checkout.
 *
 * O app NÃO lê plano nem situação daqui. A fonte é `subscription`, em
 * `platform.ts`, que o webhook mantém em dia (`packages/auth/src/stripe-sync.ts`).
 * `referenceId` é o `user.id` do dono do bar.
 */
export const stripeSubscription = pgTable(
  'stripe_subscription',
  {
    id: text('id').primaryKey(),
    plan: text('plan').notNull(),
    referenceId: text('reference_id').notNull(),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    status: text('status').default('incomplete'),
    periodStart: timestamp('period_start'),
    periodEnd: timestamp('period_end'),
    trialStart: timestamp('trial_start'),
    trialEnd: timestamp('trial_end'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').default(false),
    cancelAt: timestamp('cancel_at'),
    canceledAt: timestamp('canceled_at'),
    endedAt: timestamp('ended_at'),
    seats: integer('seats'),
    billingInterval: text('billing_interval'),
    stripeScheduleId: text('stripe_schedule_id')
  },
  (table) => [
    index('stripe_subscription_referenceId_idx').on(table.referenceId),
    index('stripe_subscription_stripeSubscriptionId_idx').on(
      table.stripeSubscriptionId
    )
  ]
)

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // better-auth admin plugin: impersonation tracking
    impersonatedBy: text('impersonated_by')
  },
  (table) => [index('session_userId_idx').on(table.userId)]
)

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  (table) => [index('account_userId_idx').on(table.userId)]
)

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)]
)

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account)
}))

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id]
  })
}))

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id]
  })
}))

/**
 * Contador de rate limit do better-auth (ESC-11).
 *
 * O armazenamento padrão é um `Map` em memória do processo. Em serverless
 * cada instância tem o seu, e ele some entre invocações — o limite existia no
 * papel e não no comportamento. Guardando no Postgres, o contador passa a ser
 * compartilhado por todas as instâncias.
 *
 * Os nomes das colunas são ditados pelo better-auth: ele acessa o modelo
 * `rateLimit` pelos campos `key`, `count` e `lastRequest`.
 */
export const rateLimit = pgTable('rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  // Milissegundos desde a época; o better-auth lê como número.
  lastRequest: bigint('last_request', { mode: 'number' }).notNull()
})

export const twoFactor = pgTable(
  'two_factor',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    verified: boolean('verified').default(true).notNull(),
    failedVerificationCount: integer('failed_verification_count')
      .default(0)
      .notNull(),
    lockedUntil: timestamp('locked_until')
  },
  (table) => [
    index('two_factor_secret_idx').on(table.secret),
    index('two_factor_userId_idx').on(table.userId)
  ]
)
