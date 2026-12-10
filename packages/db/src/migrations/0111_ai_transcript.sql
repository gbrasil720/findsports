CREATE TABLE "ai_transcript" (
	"run_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"request" jsonb NOT NULL,
	"events" jsonb NOT NULL,
	"tools" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_transcript" ADD CONSTRAINT "ai_transcript_run_id_ai_run_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."ai_run"("run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_transcript" ADD CONSTRAINT "ai_transcript_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_transcript_created_idx" ON "ai_transcript" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_transcript_user_idx" ON "ai_transcript" USING btree ("user_id","created_at");