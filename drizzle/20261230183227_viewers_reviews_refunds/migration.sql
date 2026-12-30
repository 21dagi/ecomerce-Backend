ALTER TYPE "media_kind" ADD VALUE 'refund';--> statement-breakpoint
ALTER TYPE "order_event_type" ADD VALUE 'refund-accepted' BEFORE 'refunded';--> statement-breakpoint
ALTER TYPE "order_event_type" ADD VALUE 'refund-rejected' BEFORE 'refunded';--> statement-breakpoint
ALTER TYPE "refund_status" ADD VALUE 'accepted' BEFORE 'refunded';--> statement-breakpoint
CREATE TABLE "refund_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"refund_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"amount_etb" numeric(12,2) NOT NULL,
	CONSTRAINT "refund_items_quantity_check" CHECK ("quantity" >= 1),
	CONSTRAINT "refund_items_amount_check" CHECK ("amount_etb" >= 0)
);
--> statement-breakpoint
CREATE TABLE "refund_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"refund_id" uuid NOT NULL,
	"media_id" uuid NOT NULL UNIQUE,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_view_stats" (
	"product_id" uuid PRIMARY KEY,
	"viewers" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_view_stats_viewers_check" CHECK ("viewers" >= 0)
);
--> statement-breakpoint
CREATE TABLE "review_prompts" (
	"order_id" uuid PRIMARY KEY,
	"times_closed" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_prompts_closed_check" CHECK ("times_closed" >= 0)
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "show_viewers" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "refundable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "refund_days" integer;--> statement-breakpoint
ALTER TABLE "bank_receipts" ADD COLUMN "bank_code" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "details" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "bank_code" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "bank_name" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "account_name" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "account_number" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "restocked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "refund_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ALTER COLUMN "comment" DROP NOT NULL;--> statement-breakpoint
DROP INDEX "refunds_one_open_per_order";--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_one_open_per_order" ON "refunds" ("order_id") WHERE "status" not in ('refunded', 'rejected');--> statement-breakpoint
CREATE UNIQUE INDEX "bank_receipts_reference_key" ON "bank_receipts" ("bank_code","transfer_reference") WHERE "bank_code" is not null and "transfer_reference" is not null and "decision" <> 'rejected';--> statement-breakpoint
CREATE UNIQUE INDEX "refund_items_refund_item_key" ON "refund_items" ("refund_id","order_item_id");--> statement-breakpoint
CREATE INDEX "refund_items_order_item_id_index" ON "refund_items" ("order_item_id");--> statement-breakpoint
CREATE INDEX "refund_photos_refund_id_sort_order_index" ON "refund_photos" ("refund_id","sort_order");--> statement-breakpoint
CREATE INDEX "product_view_stats_updated_at_index" ON "product_view_stats" ("updated_at");--> statement-breakpoint
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_refund_id_refunds_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_order_item_id_order_items_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id");--> statement-breakpoint
ALTER TABLE "refund_photos" ADD CONSTRAINT "refund_photos_refund_id_refunds_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "refund_photos" ADD CONSTRAINT "refund_photos_media_id_media_files_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_reviewed_by_staff_users_id_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "product_view_stats" ADD CONSTRAINT "product_view_stats_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "review_prompts" ADD CONSTRAINT "review_prompts_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_refund_days_check" CHECK ("refund_days" >= 1);--> statement-breakpoint
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_refund_days_check" CHECK (refund_days between 1 and 365);--> statement-breakpoint
ALTER TABLE "refund_events" DROP CONSTRAINT "refund_events_type_check", ADD CONSTRAINT "refund_events_type_check" CHECK ("type" in ('requested', 'accepted', 'refunded', 'rejected', 'note'));