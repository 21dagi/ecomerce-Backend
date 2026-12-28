CREATE TABLE "stock_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"receipt_number" integer UNIQUE GENERATED ALWAYS AS IDENTITY (sequence name "stock_receipts_receipt_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1001 CACHE 1),
	"request_id" uuid NOT NULL UNIQUE,
	"note" text,
	"line_count" integer NOT NULL,
	"unit_count" integer NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_receipts_unit_count_check" CHECK ("unit_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "receipt_id" uuid;--> statement-breakpoint
CREATE INDEX "stock_movements_receipt_id_index" ON "stock_movements" ("receipt_id");--> statement-breakpoint
CREATE INDEX "stock_receipts_created_at_index" ON "stock_receipts" ("created_at");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_receipt_id_stock_receipts_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "stock_receipts"("id");--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");