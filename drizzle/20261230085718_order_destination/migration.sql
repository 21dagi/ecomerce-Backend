ALTER TABLE "orders" ADD COLUMN "place_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "place_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "place_lat" double precision;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "place_lng" double precision;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_km" numeric(6,1);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_km_estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "price_per_km_etb" numeric(12,2);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "zone_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "delivery_region" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "orders_place_id_index" ON "orders" ("place_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_place_id_places_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_destination_check" CHECK (("zone_id" is null) <> ("place_name" is null) and num_nonnulls("place_name", "place_lat", "place_lng", "delivery_km", "price_per_km_etb") in (0, 5));