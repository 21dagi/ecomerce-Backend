CREATE TYPE "payment_timing" AS ENUM('pre', 'post');--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "prepay_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_timing" "payment_timing" DEFAULT 'pre'::"payment_timing" NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_reservations" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "store_settings" ALTER COLUMN "reservation_minutes" SET DEFAULT 360;--> statement-breakpoint
UPDATE "orders" SET "payment_timing" = 'post' WHERE "payment_method" = 'COD';--> statement-breakpoint
UPDATE "store_settings" SET "reservation_minutes" = 360 WHERE "reservation_minutes" = 30;--> statement-breakpoint
UPDATE "store_settings" SET "order_sms" = 'Gibe: order {order} received. {payment}' WHERE "order_sms" = 'Gibe: order {order} received. We will confirm your Chapa payment shortly.';
