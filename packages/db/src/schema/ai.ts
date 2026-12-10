import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bar, event } from './platform'

/**
 * Uma execução de IA (WEB-424): um pedido do recomendador ou uma mensagem do
 * chat (WEB-400), com todas as chamadas ao modelo que ela precisou (ferramentas,
 * nova tentativa, troca de modelo) somadas numa linha. `run_id` vai como
 * metadado ao AI Gateway, então o log do Gateway e esta linha se encontram.
 *
 * É daqui que saem os tetos: o gasto do mês (`cost_usd`), as chamadas do dia
 * por pessoa e as mensagens do chat que descontam do limite (`useful`).
 *
 * Apagar a conta não apaga a linha (`set null`): o gasto do mês continua
 * somando, e a linha já não diz de quem era.
 */
export const aiRun = pgTable(
  'ai_run',
  {
    runId: text('run_id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id').references(() => user.id, {
      onDelete: 'set null'
    }),
    // `weekly_games`: a rotina dos jogos da semana (WEB-433), sem pessoa.
    feature: text('feature', {
      enum: ['recommender', 'chat', 'weekly_games']
    }).notNull(),
    // Braço do teste ("a", "b", "c"), sorteado por pessoa.
    variant: text('variant').notNull(),
    // O modelo do braço sorteado e o que respondeu de fato (outro, depois de
    // falhar duas vezes; nulo se nenhum respondeu).
    assignedModel: text('assigned_model').notNull(),
    servedModel: text('served_model'),
    latencyMs: integer('latency_ms').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costUsd: numeric('cost_usd', {
      precision: 12,
      scale: 6,
      mode: 'number'
    })
      .notNull()
      .default(0),
    // `running` enquanto a execução corre (a linha nasce no começo);
    // `stopped` quando o torcedor parou a resposta (`ai.stop`, WEB-430).
    status: text('status', {
      enum: ['ok', 'timeout', 'error', 'fallback', 'stopped', 'running']
    }).notNull(),
    cacheHit: boolean('cache_hit').notNull().default(false),
    // Mensagem do chat que gerou resposta útil: só ela desconta do limite
    // (10 por dia, 100 por mês). Erro, demora, resposta parada e tentativa
    // interna não contam.
    useful: boolean('useful').notNull().default(false),
    // Polegar da resposta (1 ou -1), a métrica secundária do teste.
    feedback: smallint('feedback'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull()
  },
  (table) => [
    // Limites por pessoa (dia e mês) e o cascade de `user`.
    index('ai_run_user_created_idx').on(table.userId, table.createdAt),
    // Gasto do mês, para a trava própria.
    index('ai_run_created_idx').on(table.createdAt),
    check(
      'ai_run_feedback',
      sql`${table.feedback} IS NULL OR ${table.feedback} IN (-1, 1)`
    )
  ]
)

/**
 * O que a pessoa fez depois da resposta (métrica principal do teste do chat):
 * abriu um bar citado, marcou "Vou assistir", pediu a rota, ligou ou abriu o
 * WhatsApp do bar (WEB-427). Texto sem CHECK no banco: valor novo não pede
 * migration.
 */
export const aiAction = pgTable(
  'ai_action',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    runId: text('run_id')
      .notNull()
      .references(() => aiRun.runId, { onDelete: 'cascade' }),
    // `call` e `remind` vêm do "Confirmar" de uma proposta da IA (R24).
    kind: text('kind', {
      enum: [
        'open_bar',
        'going',
        'route',
        'phone',
        'whatsapp',
        'call',
        'remind'
      ]
    }).notNull(),
    barId: text('bar_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull()
  },
  (table) => [index('ai_action_run_idx').on(table.runId)]
)

/**
 * O que a IA propôs fazer (R24, `marcar_vou_assistir` e `lembrar`): nada muda
 * sem o "Confirmar" do torcedor, que chega em `ai.confirm` com este id. Vale
 * uma vez e só para o dono do `run_id` (`used_at`).
 */
export const aiProposal = pgTable(
  'ai_proposal',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    runId: text('run_id')
      .notNull()
      .references(() => aiRun.runId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    eventId: text('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    // "Vou assistir" entra na proposta de `marcar_vou_assistir`; o lembrete,
    // em todas; o amigo, só se o pedido chamou um amigo aceito.
    offersGoing: boolean('offers_going').notNull(),
    friendId: text('friend_id').references(() => user.id, {
      onDelete: 'set null'
    }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull()
  },
  (table) => [index('ai_proposal_run_idx').on(table.runId)]
)

/**
 * Exceção da IA para uma pessoa numa função (redesign do Houdini): desligar
 * a IA (`off`) ou fixar o braço do teste (`variant`, com o braço em
 * `variant`). Quem lê: o sorteio do braço (chat e recomendador) e o `runAi`.
 * Quem tem exceção no período sai da comparação do teste no relatório.
 *
 * Remover não apaga: grava `revoked_at`, para o relatório saber que a pessoa
 * teve exceção naquele período. Uma viva por pessoa e função (criar outra
 * encerra a anterior). Prazo nulo é "sem prazo".
 */
export const aiOverride = pgTable(
  'ai_override',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    feature: text('feature', { enum: ['chat', 'recommender'] }).notNull(),
    rule: text('rule', { enum: ['off', 'variant'] }).notNull(),
    // O braço fixo ("a", "b" no chat; "a", "c" no recomendador). Nulo no `off`.
    variant: text('variant'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    reason: text('reason').notNull(),
    createdBy: text('created_by').references(() => user.id, {
      onDelete: 'set null'
    }),
    createdByName: text('created_by_name'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull()
  },
  (table) => [
    uniqueIndex('ai_override_live_idx')
      .on(table.userId, table.feature)
      .where(sql`${table.revokedAt} IS NULL`),
    check(
      'ai_override_variant',
      sql`(${table.rule} = 'off' AND ${table.variant} IS NULL) OR (${table.rule} = 'variant' AND ${table.variant} IN ('a', 'b', 'c'))`
    )
  ]
)

/**
 * A conversa inteira de uma mensagem do Jules, só de conta de teste: admin,
 * QA (os padrões do preview) e os e-mails de `ai.transcript_emails` (o teste
 * interno da Apple). Para conferir comportamento e aparência de cada
 * conversa (dono, 09/12/2026). Os outros torcedores seguem sem texto
 * guardado no servidor.
 *
 * `request` é o pedido como chegou (mensagem, histórico, origem, raio, dia),
 * `events` o que a tela recebeu na ordem, `tools` cada ferramenta com os
 * argumentos e o que devolveu ao modelo. Sai depois de 30 dias (rotina
 * `ai_stale_runs`) e com a conta.
 */
export const aiTranscript = pgTable(
  'ai_transcript',
  {
    runId: text('run_id')
      .primaryKey()
      .references(() => aiRun.runId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    request: jsonb('request').notNull(),
    events: jsonb('events').notNull(),
    tools: jsonb('tools').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull()
  },
  (table) => [
    index('ai_transcript_created_idx').on(table.createdAt),
    index('ai_transcript_user_idx').on(table.userId, table.createdAt)
  ]
)
