CREATE TABLE "ai_override" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"feature" text NOT NULL,
	"rule" text NOT NULL,
	"variant" text,
	"expires_at" timestamp with time zone,
	"reason" text NOT NULL,
	"created_by" text,
	"created_by_name" text,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_override_variant" CHECK (("ai_override"."rule" = 'off' AND "ai_override"."variant" IS NULL) OR ("ai_override"."rule" = 'variant' AND "ai_override"."variant" IN ('a', 'b', 'c')))
);
--> statement-breakpoint
ALTER TABLE "ai_override" ADD CONSTRAINT "ai_override_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_override" ADD CONSTRAINT "ai_override_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_override_live_idx" ON "ai_override" USING btree ("user_id","feature") WHERE "ai_override"."revoked_at" IS NULL;