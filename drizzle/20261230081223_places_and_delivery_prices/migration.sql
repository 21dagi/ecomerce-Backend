CREATE TYPE "delivery_origin_status" AS ENUM('calculating', 'active');--> statement-breakpoint
CREATE TYPE "distance_source" AS ENUM('road', 'straight');--> statement-breakpoint
CREATE TYPE "place_kind" AS ENUM('area', 'town', 'building', 'transport', 'education', 'health', 'worship', 'shop', 'food', 'hotel', 'office', 'park', 'other');--> statement-breakpoint
CREATE TABLE "delivery_origins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"status" "delivery_origin_status" DEFAULT 'calculating'::"delivery_origin_status" NOT NULL,
	"last_error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_pricing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"price_per_km_etb" numeric(10,2) DEFAULT '40.00' NOT NULL,
	"free_km" numeric(5,1) DEFAULT '3' NOT NULL,
	"starting_fee_etb" numeric(10,2) DEFAULT '0.00' NOT NULL,
	"minimum_fee_etb" numeric(10,2) DEFAULT '0.00' NOT NULL,
	"round_to_etb" integer DEFAULT 5 NOT NULL,
	"max_km" numeric(5,1) DEFAULT '30' NOT NULL,
	"cod_max_km" numeric(5,1) DEFAULT '15' NOT NULL,
	"same_day_max_km" numeric(5,1) DEFAULT '10' NOT NULL,
	"later_days" integer DEFAULT 1 NOT NULL,
	"straight_margin_percent" integer DEFAULT 30 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_pricing_fees_check" CHECK ("price_per_km_etb" >= 0 and "starting_fee_etb" >= 0 and "minimum_fee_etb" >= 0 and "round_to_etb" > 0),
	CONSTRAINT "delivery_pricing_km_check" CHECK ("free_km" >= 0 and "max_km" > 0 and "cod_max_km" >= 0 and "same_day_max_km" >= 0),
	CONSTRAINT "delivery_pricing_other_check" CHECK ("later_days" >= 1 and "straight_margin_percent" >= 0)
);
--> statement-breakpoint
CREATE TABLE "place_distances" (
	"origin_id" uuid,
	"place_id" uuid,
	"meters" integer NOT NULL,
	"source" "distance_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_distances_pkey" PRIMARY KEY("origin_id","place_id"),
	CONSTRAINT "place_distances_meters_check" CHECK ("meters" >= 0)
);
--> statement-breakpoint
CREATE TABLE "place_search_misses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"search_key" text NOT NULL UNIQUE,
	"query" text NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"source_key" text UNIQUE,
	"name" text NOT NULL,
	"name_am" text,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"kind" "place_kind" NOT NULL,
	"area" text,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"importance" smallint DEFAULT 50 NOT NULL,
	"search_text" text NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "places_lat_check" CHECK ("lat" between 3 and 15),
	CONSTRAINT "places_lng_check" CHECK ("lng" between 32 and 49),
	CONSTRAINT "places_importance_check" CHECK ("importance" between 0 and 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_origins_status_key" ON "delivery_origins" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_pricing_single_row" ON "delivery_pricing" ((true));--> statement-breakpoint
CREATE INDEX "place_distances_place_id_index" ON "place_distances" ("place_id");--> statement-breakpoint
CREATE INDEX "place_search_misses_times_index" ON "place_search_misses" ("times");--> statement-breakpoint
CREATE INDEX "place_search_misses_last_at_index" ON "place_search_misses" ("last_at");--> statement-breakpoint
CREATE INDEX "places_search_text_trgm_idx" ON "places" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "places_importance_index" ON "places" ("importance");--> statement-breakpoint
ALTER TABLE "delivery_origins" ADD CONSTRAINT "delivery_origins_created_by_staff_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "delivery_pricing" ADD CONSTRAINT "delivery_pricing_updated_by_staff_users_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "place_distances" ADD CONSTRAINT "place_distances_origin_id_delivery_origins_id_fkey" FOREIGN KEY ("origin_id") REFERENCES "delivery_origins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "place_distances" ADD CONSTRAINT "place_distances_place_id_places_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE CASCADE;