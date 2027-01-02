CREATE TABLE "share_link" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"bar_id" text NOT NULL,
	"user_id" text,
	"role" text NOT NULL,
	"kind" text NOT NULL,
	"palette" text NOT NULL,
	"font" text NOT NULL,
	"call" smallint DEFAULT 0 NOT NULL,
	"photo_id" text,
	"show_going" boolean DEFAULT true NOT NULL,
	"opens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_link_role" CHECK ("share_link"."role" in ('bar', 'fan')),
	CONSTRAINT "share_link_kind" CHECK ("share_link"."kind" in ('jogo', 'bar', 'oferta')),
	CONSTRAINT "share_link_palette" CHECK ("share_link"."palette" in ('noite', 'dia', 'foto')),
	CONSTRAINT "share_link_font" CHECK ("share_link"."font" in ('anton', 'archivo', 'mono'))
);
--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_bar_id_bar_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bar"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "share_link_bar_created_idx" ON "share_link" USING btree ("bar_id","created_at");--> statement-breakpoint
CREATE INDEX "share_link_user_event_idx" ON "share_link" USING btree ("user_id","event_id");--> statement-breakpoint
CREATE INDEX "share_link_event_idx" ON "share_link" USING btree ("event_id");