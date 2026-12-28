ALTER TABLE "store_settings" ALTER COLUMN "checkout_hold_minutes" SET DEFAULT 15;--> statement-breakpoint
UPDATE "store_settings" SET "checkout_hold_minutes" = 15 WHERE "checkout_hold_minutes" IS NULL;
