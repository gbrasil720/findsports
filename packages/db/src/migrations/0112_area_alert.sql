CREATE TABLE "area_alert" (
	"user_id" text PRIMARY KEY NOT NULL,
	"latitude" numeric(4, 2) NOT NULL,
	"longitude" numeric(5, 2) NOT NULL,
	"radius_km" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "area_alert_radius" CHECK ("area_alert"."radius_km" between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "area_alert" ADD CONSTRAINT "area_alert_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;