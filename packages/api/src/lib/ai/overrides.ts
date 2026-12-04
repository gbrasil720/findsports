import { db, type SQL, sql } from '@findsports_oficial/db'

/**
 * Exceção da IA por pessoa (`ai_override`, redesign do Houdini): desligar a
 * IA ou fixar o braço do teste numa função, com prazo e motivo. O sorteio do
 * braço (chat e recomendador) e o `runAi` leem; o relatório tira da
 * comparação quem teve exceção no período.
 */

export const OVERRIDE_FEATURES = ['chat', 'recommender'] as const
export type OverrideFeature = (typeof OVERRIDE_FEATURES)[number]

/** Os braços que cada função aceita fixar. */
export const OVERRIDE_VARIANTS = {
  chat: ['a', 'b'],
  recommender: ['a', 'c']
} as const satisfies Record<OverrideFeature, readonly string[]>

export type ActiveOverride =
  | { rule: 'off' }
  | { rule: 'variant'; variant: string }

type Exec = Pick<typeof db, 'execute'>

/** A exceção viva da pessoa na função: sem remover e dentro do prazo. */
export async function readOverride(
  userId: string,
  feature: OverrideFeature,
  now = new Date(),
  exec: Exec = db
): Promise<ActiveOverride | null> {
  const result = await exec.execute<{
    rule: 'off' | 'variant'
    variant: string | null
  }>(sql`
    SELECT rule, variant FROM ai_override
    WHERE user_id = ${userId} AND feature = ${feature} AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > ${now})
    LIMIT 1
  `)
  const row = result.rows[0]
  if (!row) return null
  return row.rule === 'variant' && row.variant
    ? { rule: 'variant', variant: row.variant }
    : { rule: 'off' }
}

/**
 * O braço da pessoa com a exceção por cima do sorteio. Nulo é a IA
 * desligada para ela. Braço fixo que a função não tem (o B no recomendador)
 * fica com o sorteado.
 */
export function applyOverride<V extends string>(
  override: ActiveOverride | null,
  drawn: V,
  allowed: readonly V[]
): V | null {
  if (!override) return drawn
  if (override.rule === 'off') return null
  return (allowed as readonly string[]).includes(override.variant)
    ? (override.variant as V)
    : drawn
}

/**
 * A pessoa da coluna teve exceção desta função valendo em algum momento do
 * período (`start` até agora). O fim é o que vier primeiro, remover ou o
 * prazo; sem nenhum dos dois, ainda vale.
 */
export function hadOverride(
  feature: OverrideFeature,
  start: Date | null,
  userColumn: SQL
): SQL {
  const overlaps = start
    ? sql`coalesce(least(o.revoked_at, o.expires_at), 'infinity'::timestamptz) > ${start}`
    : sql`true`
  return sql`EXISTS (
    SELECT 1 FROM ai_override o
    WHERE o.user_id = ${userColumn} AND o.feature = ${feature} AND ${overlaps}
  )`
}
