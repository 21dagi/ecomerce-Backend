CREATE TABLE "bank_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"bank_code" text NOT NULL,
	"bank_name" text NOT NULL,
	"account_name" text NOT NULL,
	"account_number" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_addresses" DROP CONSTRAINT "customer_addresses_zone_id_delivery_zones_id_fkey";--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD COLUMN "place_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD COLUMN "place_name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD COLUMN "lat" double precision NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD COLUMN "lng" double precision NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD COLUMN "buy_now" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_addresses" DROP COLUMN "zone_id";--> statement-breakpoint
ALTER TABLE "customer_addresses" ALTER COLUMN "recipient_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_addresses" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "customer_addresses_place_id_index" ON "customer_addresses" ("place_id");--> statement-breakpoint
CREATE INDEX "places_lat_lng_index" ON "places" ("lat","lng");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_accounts_number_key" ON "bank_accounts" ("bank_code","account_number");--> statement-breakpoint
CREATE INDEX "bank_accounts_active_sort_order_index" ON "bank_accounts" ("active","sort_order");--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_place_id_places_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_lat_check" CHECK ("lat" between 3 and 15);--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_lng_check" CHECK ("lng" between 32 and 49);