ALTER TABLE "support_chat_threads" ADD COLUMN "staff_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_chat_threads" ADD COLUMN "customer_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_chat_threads" ADD COLUMN "blocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_chat_threads" ADD COLUMN "blocked_by" uuid;--> statement-breakpoint
ALTER TABLE "support_chat_threads" ADD CONSTRAINT "support_chat_threads_blocked_by_staff_users_id_fkey" FOREIGN KEY ("blocked_by") REFERENCES "staff_users"("id") ON DELETE SET NULL;