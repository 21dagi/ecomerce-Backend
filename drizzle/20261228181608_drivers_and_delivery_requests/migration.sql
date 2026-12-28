CREATE TYPE "application_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "delivery_request_status" AS ENUM('waiting', 'accepted', 'declined', 'expired', 'withdrawn', 'cancelled');--> statement-breakpoint
CREATE TYPE "vehicle_field" AS ENUM('brand', 'model', 'color', 'seats', 'load_capacity', 'engine_size');--> statement-breakpoint
ALTER TYPE "media_kind" ADD VALUE 'driver_licence';--> statement-breakpoint
ALTER TYPE "notification_kind" ADD VALUE 'driver';--> statement-breakpoint
ALTER TYPE "order_event_type" ADD VALUE 'driver-requested';--> statement-breakpoint
ALTER TYPE "order_event_type" ADD VALUE 'driver-confirmed';--> statement-breakpoint
ALTER TYPE "order_event_type" ADD VALUE 'driver-problem';--> statement-breakpoint
ALTER TYPE "order_event_type" ADD VALUE 'driver-cancelled';--> statement-breakpoint
ALTER TYPE "sms_template_kind" ADD VALUE 'driver_request';--> statement-breakpoint
ALTER TYPE "sms_template_kind" ADD VALUE 'driver_cancelled';--> statement-breakpoint
ALTER TYPE "sms_template_kind" ADD VALUE 'application_approved';--> statement-breakpoint
ALTER TYPE "sms_template_kind" ADD VALUE 'application_rejected';--> statement-breakpoint
CREATE TABLE "delivery_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"address" text NOT NULL,
	"contact_person" text,
	"declared_driver_count" integer,
	"status" "application_status" DEFAULT 'pending'::"application_status" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"applicant_customer_id" uuid,
	"created_by" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_companies_declared_driver_count_check" CHECK ("declared_driver_count" > 0),
	CONSTRAINT "delivery_companies_rejection_reason_check" CHECK ("status" <> 'rejected' or "rejection_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "delivery_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"driver_id" uuid NOT NULL,
	"driver_name" text NOT NULL,
	"driver_phone" text NOT NULL,
	"company_name" text,
	"delivery_date" date NOT NULL,
	"note" text,
	"status" "delivery_request_status" DEFAULT 'waiting'::"delivery_request_status" NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"responded_at" timestamp with time zone,
	"confirmed_by" uuid,
	"reason" text,
	"staff_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_requests_responded_check" CHECK ("status" not in ('accepted', 'declined', 'withdrawn') or "responded_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "driver_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"driver_id" uuid NOT NULL UNIQUE,
	"vehicle_type_id" uuid NOT NULL,
	"custom_type" text,
	"brand" text,
	"model" text,
	"color" text,
	"plate" text,
	"plate_reserved" boolean DEFAULT true NOT NULL,
	"seats" smallint,
	"load_capacity_kg" integer,
	"engine_size" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_vehicles_seats_check" CHECK ("seats" > 0),
	CONSTRAINT "driver_vehicles_load_check" CHECK ("load_capacity_kg" > 0)
);
--> statement-breakpoint
CREATE TABLE "vehicle_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"vehicle_type_id" uuid,
	"field" "vehicle_field" NOT NULL,
	"parent_id" uuid,
	"value" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "vehicle_options_value_key" UNIQUE NULLS NOT DISTINCT("vehicle_type_id","field","parent_id","value"),
	CONSTRAINT "vehicle_options_parent_check" CHECK (("field" = 'model') = ("parent_id" is not null)),
	CONSTRAINT "vehicle_options_number_check" CHECK ("field" not in ('seats', 'load_capacity') or "value" ~ '^[1-9][0-9]*$')
);
--> statement-breakpoint
CREATE TABLE "vehicle_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"fields" "vehicle_field"[] NOT NULL,
	"plate_required" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_request_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"handed_over_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_request_orders_request_id_order_id_unique" UNIQUE("request_id","order_id")
);
--> statement-breakpoint
ALTER TABLE "couriers" RENAME TO "drivers";--> statement-breakpoint
ALTER TABLE "drivers" RENAME CONSTRAINT "couriers_pkey" TO "drivers_pkey";--> statement-breakpoint
ALTER TABLE "shipments" RENAME CONSTRAINT "shipments_courier_id_couriers_id_fkey" TO "shipments_courier_id_drivers_id_fkey";--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "company_id" uuid;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "available_days" smallint[] DEFAULT '{}'::smallint[] NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "away_until" date;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "licence_media_id" uuid;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "status" "application_status" DEFAULT 'pending'::"application_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "applicant_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "note" text;--> statement-breakpoint
UPDATE "drivers" SET "status" = 'approved', "reviewed_at" = "created_at";--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "delivery_request_id" uuid;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD COLUMN "shipment_id" uuid;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD COLUMN "delivery_request_id" uuid;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "driver_response_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "pickup_address" text;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "driver_sms" text DEFAULT 'Gibe: {count} to deliver on {date}. Please answer before {time}: {link}' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_companies_name_key" ON "delivery_companies" (lower("name")) WHERE "status" <> 'rejected';--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_companies_applicant_key" ON "delivery_companies" ("applicant_customer_id") WHERE "status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "delivery_companies_status_created_at_index" ON "delivery_companies" ("status","created_at");--> statement-breakpoint
CREATE INDEX "delivery_requests_driver_id_created_at_index" ON "delivery_requests" ("driver_id","created_at");--> statement-breakpoint
CREATE INDEX "delivery_requests_status_expires_at_index" ON "delivery_requests" ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_vehicles_plate_key" ON "driver_vehicles" (regexp_replace(upper("plate"), '[[:space:]./-]', '', 'g')) WHERE "plate_reserved";--> statement-breakpoint
CREATE INDEX "driver_vehicles_vehicle_type_id_index" ON "driver_vehicles" ("vehicle_type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drivers_phone_key" ON "drivers" ("phone") WHERE "status" <> 'rejected';--> statement-breakpoint
CREATE UNIQUE INDEX "drivers_self_applicant_key" ON "drivers" ("applicant_customer_id") WHERE "company_id" is null and "status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "drivers_company_id_index" ON "drivers" ("company_id");--> statement-breakpoint
CREATE INDEX "drivers_status_created_at_index" ON "drivers" ("status","created_at");--> statement-breakpoint
CREATE INDEX "vehicle_options_parent_id_index" ON "vehicle_options" ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_request_orders_one_current_per_order" ON "delivery_request_orders" ("order_id") WHERE "is_current";--> statement-breakpoint
CREATE INDEX "delivery_request_orders_order_id_created_at_index" ON "delivery_request_orders" ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "shipments_delivery_request_id_index" ON "shipments" ("delivery_request_id");--> statement-breakpoint
CREATE INDEX "sms_messages_delivery_request_id_index" ON "sms_messages" ("delivery_request_id");--> statement-breakpoint
ALTER TABLE "delivery_companies" ADD CONSTRAINT "delivery_companies_applicant_customer_id_customers_id_fkey" FOREIGN KEY ("applicant_customer_id") REFERENCES "customers"("id");--> statement-breakpoint
ALTER TABLE "delivery_companies" ADD CONSTRAINT "delivery_companies_created_by_staff_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "delivery_companies" ADD CONSTRAINT "delivery_companies_reviewed_by_staff_users_id_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "delivery_requests" ADD CONSTRAINT "delivery_requests_driver_id_drivers_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id");--> statement-breakpoint
ALTER TABLE "delivery_requests" ADD CONSTRAINT "delivery_requests_confirmed_by_staff_users_id_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "delivery_requests" ADD CONSTRAINT "delivery_requests_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "driver_vehicles" ADD CONSTRAINT "driver_vehicles_driver_id_drivers_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "driver_vehicles" ADD CONSTRAINT "driver_vehicles_vehicle_type_id_vehicle_types_id_fkey" FOREIGN KEY ("vehicle_type_id") REFERENCES "vehicle_types"("id");--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_company_id_delivery_companies_id_fkey" FOREIGN KEY ("company_id") REFERENCES "delivery_companies"("id");--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_licence_media_id_media_files_id_fkey" FOREIGN KEY ("licence_media_id") REFERENCES "media_files"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_applicant_customer_id_customers_id_fkey" FOREIGN KEY ("applicant_customer_id") REFERENCES "customers"("id");--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_created_by_staff_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_reviewed_by_staff_users_id_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "vehicle_options" ADD CONSTRAINT "vehicle_options_vehicle_type_id_vehicle_types_id_fkey" FOREIGN KEY ("vehicle_type_id") REFERENCES "vehicle_types"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "vehicle_options" ADD CONSTRAINT "vehicle_options_parent_id_vehicle_options_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "vehicle_options"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "delivery_request_orders" ADD CONSTRAINT "delivery_request_orders_request_id_delivery_requests_id_fkey" FOREIGN KEY ("request_id") REFERENCES "delivery_requests"("id");--> statement-breakpoint
ALTER TABLE "delivery_request_orders" ADD CONSTRAINT "delivery_request_orders_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_delivery_request_id_delivery_requests_id_fkey" FOREIGN KEY ("delivery_request_id") REFERENCES "delivery_requests"("id");--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_shipment_id_shipments_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id");--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_delivery_request_id_delivery_requests_id_fkey" FOREIGN KEY ("delivery_request_id") REFERENCES "delivery_requests"("id");--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_available_days_check" CHECK ("available_days" <@ '{1,2,3,4,5,6,7}'::smallint[]);--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_rejection_reason_check" CHECK ("status" <> 'rejected' or "rejection_reason" is not null);--> statement-breakpoint
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_driver_response_minutes_check" CHECK (driver_response_minutes > 0);