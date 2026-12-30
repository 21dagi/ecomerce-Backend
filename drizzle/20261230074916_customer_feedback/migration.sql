CREATE TYPE "feedback_status" AS ENUM('new', 'in_progress', 'resolved');--> statement-breakpoint
CREATE TYPE "feedback_topic" AS ENUM('website', 'products', 'delivery', 'payment', 'support', 'other');--> statement-breakpoint
ALTER TYPE "media_kind" ADD VALUE 'feedback';--> statement-breakpoint
CREATE TABLE "customer_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"phone" text,
	"rating" smallint NOT NULL,
	"topic" "feedback_topic" NOT NULL,
	"message" text NOT NULL,
	"page_path" text,
	"photo_media_id" uuid,
	"status" "feedback_status" DEFAULT 'new'::"feedback_status" NOT NULL,
	"staff_note" text,
	"handled_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_feedback_rating_check" CHECK ("rating" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "store_address" text DEFAULT 'Bole Dembel, Addis Ababa' NOT NULL;--> statement-breakpoint
CREATE INDEX "customer_feedback_status_created_at_index" ON "customer_feedback" ("status","created_at");--> statement-breakpoint
CREATE INDEX "customer_feedback_created_at_index" ON "customer_feedback" ("created_at");--> statement-breakpoint
CREATE INDEX "customer_feedback_customer_id_index" ON "customer_feedback" ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_feedback_photo_media_id_index" ON "customer_feedback" ("photo_media_id");--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_photo_media_id_media_files_id_fkey" FOREIGN KEY ("photo_media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_handled_by_staff_users_id_fkey" FOREIGN KEY ("handled_by") REFERENCES "staff_users"("id");