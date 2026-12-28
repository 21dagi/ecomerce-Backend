CREATE TABLE "driver_request_totals" (
	"driver_id" uuid,
	"day" date,
	"declined" integer DEFAULT 0 NOT NULL,
	"expired" integer DEFAULT 0 NOT NULL,
	"withdrawn" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL,
	"answers" integer DEFAULT 0 NOT NULL,
	"answer_seconds" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "driver_request_totals_pkey" PRIMARY KEY("driver_id","day")
);
--> statement-breakpoint
ALTER TABLE "delivery_requests" DROP CONSTRAINT "delivery_requests_token_hash_key";--> statement-breakpoint
ALTER TABLE "delivery_requests" ALTER COLUMN "token_hash" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_requests_live_token_key" ON "delivery_requests" ("token_hash") WHERE "token_hash" is not null;--> statement-breakpoint
ALTER TABLE "driver_request_totals" ADD CONSTRAINT "driver_request_totals_driver_id_drivers_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE;