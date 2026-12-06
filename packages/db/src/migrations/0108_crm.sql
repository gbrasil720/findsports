CREATE TYPE "public"."crm_lead_status" AS ENUM('lead', 'cold_call', 'negotiation', 'follow_up', 'closed', 'lost');--> statement-breakpoint
CREATE TABLE "crm_call_session" (
	"id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp NOT NULL,
	"duration_seconds" integer NOT NULL,
	"calls" integer NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_event" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text,
	"title" text NOT NULL,
	"description" text,
	"location" text,
	"starts_at" timestamp NOT NULL,
	"ends_at" timestamp NOT NULL,
	"category" text,
	"color" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "crm_event_ends_after_starts" CHECK ("crm_event"."ends_at" > "crm_event"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "crm_interaction" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"from_status" "crm_lead_status",
	"to_status" "crm_lead_status",
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_lead" (
	"id" text PRIMARY KEY NOT NULL,
	"company_name" text NOT NULL,
	"contact_name" text NOT NULL,
	"role" text,
	"email" text,
	"phone" text,
	"phone_digits" text,
	"status" "crm_lead_status" DEFAULT 'lead' NOT NULL,
	"notes" text,
	"neighborhood" text,
	"city" text,
	"bar_id" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"last_interaction_at" timestamp,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_task" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"title" text NOT NULL,
	"type" text,
	"priority" text DEFAULT 'medium' NOT NULL,
	"due_at" timestamp,
	"description" text,
	"done_at" timestamp,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_call_session" ADD CONSTRAINT "crm_call_session_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_event" ADD CONSTRAINT "crm_event_lead_id_crm_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_lead"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_event" ADD CONSTRAINT "crm_event_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_interaction" ADD CONSTRAINT "crm_interaction_lead_id_crm_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_interaction" ADD CONSTRAINT "crm_interaction_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_lead" ADD CONSTRAINT "crm_lead_bar_id_bar_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bar"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_lead" ADD CONSTRAINT "crm_lead_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_task" ADD CONSTRAINT "crm_task_lead_id_crm_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_task" ADD CONSTRAINT "crm_task_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_call_session_started_at_idx" ON "crm_call_session" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "crm_event_starts_at_idx" ON "crm_event" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "crm_interaction_lead_idx" ON "crm_interaction" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "crm_lead_status_idx" ON "crm_lead" USING btree ("status");--> statement-breakpoint
CREATE INDEX "crm_lead_phone_digits_idx" ON "crm_lead" USING btree ("phone_digits");--> statement-breakpoint
CREATE INDEX "crm_lead_email_idx" ON "crm_lead" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "crm_lead_bar_id_idx" ON "crm_lead" USING btree ("bar_id");--> statement-breakpoint
CREATE INDEX "crm_task_lead_idx" ON "crm_task" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "crm_task_due_at_idx" ON "crm_task" USING btree ("due_at");