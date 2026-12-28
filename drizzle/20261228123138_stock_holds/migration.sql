ALTER TABLE "stock_reservations" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "checkout_hold_minutes" integer;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "max_unpaid_orders" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_reservations" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_reservations" ALTER COLUMN "order_item_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "stock_reservations_customer_id_status_index" ON "stock_reservations" ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_reservations_checkout_product_key" ON "stock_reservations" ("customer_id","product_id") WHERE "order_id" is null and "variant_id" is null and "status" = 'held';--> statement-breakpoint
CREATE UNIQUE INDEX "stock_reservations_checkout_variant_key" ON "stock_reservations" ("customer_id","variant_id") WHERE "order_id" is null and "variant_id" is not null and "status" = 'held';--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_owner_check" CHECK (("order_id" is not null and "order_item_id" is not null) or ("order_id" is null and "order_item_id" is null and "customer_id" is not null and "expires_at" is not null));--> statement-breakpoint
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_checkout_hold_minutes_check" CHECK (checkout_hold_minutes > 0);--> statement-breakpoint
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_max_unpaid_orders_check" CHECK (max_unpaid_orders > 0);--> statement-breakpoint
UPDATE "stock_reservations" r SET "customer_id" = o."customer_id" FROM "orders" o WHERE o."id" = r."order_id";
