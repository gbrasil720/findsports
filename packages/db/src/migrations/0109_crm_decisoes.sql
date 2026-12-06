ALTER TABLE "crm_lead" ALTER COLUMN "contact_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_task" ADD COLUMN "due_all_day" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "paid_since" timestamp;--> statement-breakpoint
-- Backfill de quem paga hoje (`isPaying` do Números), uma vez, pela estimativa
-- que o Painel do Comercial usava (`paidSince`, que saiu): o fim do teste de
-- 90 dias ou o começo do ciclo atual, o menor. Daqui em diante o webhook grava.
UPDATE "subscription" s SET "paid_since" = CASE
  WHEN s."current_period_end" IS NULL THEN s."created_at" + interval '90 days'
  ELSE least(
    s."created_at" + interval '90 days',
    s."current_period_end" - CASE
      WHEN (CASE WHEN s."provider" = 'abacatepay' THEN s."billing_interval"
        ELSE coalesce((
          SELECT ss."billing_interval" FROM "stripe_subscription" ss
          WHERE ss."stripe_subscription_id" = s."external_subscription_id"
            AND ss."billing_interval" IS NOT NULL
          LIMIT 1
        ), s."billing_interval") END) = 'year'
      THEN interval '1 year' ELSE interval '1 month' END
  )
END
WHERE s."status" = 'active' AND s."external_subscription_id" IS NOT NULL AND s."paid_since" IS NULL;
