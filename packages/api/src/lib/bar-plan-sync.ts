import { db, sql } from '@findsports_oficial/db'

/**
 * Reaplica em `bar.plan` o plano vigente de cada assinatura (WEB-129).
 *
 * A trigger `subscription_bar_plan_sync` cobre toda escrita em
 * `subscription`. O que ela não vê é o trial que vence sem ninguém escrever
 * na linha: a vigência depende do relógio. Esta reconciliação roda no cron
 * diário do Worker e usa a mesma função do banco que a trigger
 * (`subscription_current_plan`, migration 0050).
 *
 * Consequência: um trial vencido segue na camada do plano na busca até a
 * próxima execução, no máximo 24 horas. Recurso pago não espera por isso,
 * decide na hora por `getCurrentPlan`.
 *
 * O mesmo relógio tira do ar o bar cujo teste grátis do cadastro venceu sem
 * contratação (WEB-357): `trialing`, sem assinatura no Stripe, com o período
 * vencido ou sem data. Só desliga: quem religa é `applyStripeSubscription`,
 * quando o dono contrata. `past_due` é de quem já assina e segue no ar, com
 * os recursos do Starter. O atraso é o mesmo da projeção, até 24 horas.
 *
 * Devolve quantos bares mudaram de plano e quantos saíram do ar, que o
 * Bastidores do Houdini mostra (WEB-389). De quebra conserta qualquer
 * dessincronia da projeção.
 */
export async function reconcileBarPlans(): Promise<{
  updated: number
  offAir: number
}> {
  const result = await db.execute(sql`
    UPDATE bar b
    SET plan = subscription_current_plan(s.plan, s.status, s.current_period_end)
    FROM subscription s
    WHERE s.bar_id = b.id
      AND b.plan IS DISTINCT FROM
        subscription_current_plan(s.plan, s.status, s.current_period_end)
    RETURNING b.id
  `)
  // `current_period_end` é `timestamp` sem fuso, lido como UTC: a mesma
  // comparação de `subscription_current_plan`.
  const expired = await db.execute(sql`
    UPDATE bar b
    SET is_active = false
    FROM subscription s
    WHERE s.bar_id = b.id
      AND b.is_active
      AND s.status = 'trialing'
      AND s.external_subscription_id IS NULL
      AND (
        s.current_period_end IS NULL
        OR s.current_period_end <= (now() AT TIME ZONE 'UTC')
      )
    RETURNING b.id
  `)
  // Pix cancelado pelo painel: a AbacatePay só cancela na hora,
  // então o fim do mês pago é nosso. Passado o `cancel_at`, a assinatura
  // acaba e o bar sai do ar, como o `canceled` do Stripe. Na App Store o
  // Superwall avisa o fim; aqui é a rede para o aviso que se perder.
  const pixEnded = await db.execute(sql`
    WITH ended AS (
      UPDATE subscription s
      SET status = 'cancelled', cancel_at = NULL
      WHERE s.provider IN ('abacatepay', 'app_store')
        AND s.status IN ('active', 'past_due')
        AND s.cancel_at IS NOT NULL
        AND s.cancel_at <= (now() AT TIME ZONE 'UTC')
      RETURNING s.bar_id
    )
    UPDATE bar b SET is_active = false
    FROM ended WHERE ended.bar_id = b.id
    RETURNING b.id
  `)
  const counts = {
    updated: result.rows.length,
    offAir: expired.rows.length + pixEnded.rows.length
  }
  console.log(
    JSON.stringify({ evt: 'bar_plan_reconcile', ok: true, ...counts })
  )
  return counts
}
