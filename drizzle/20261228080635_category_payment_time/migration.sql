ALTER TABLE "categories" ADD COLUMN "payment_minutes" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_minutes" integer;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_payment_minutes_check" CHECK ("payment_minutes" > 0);