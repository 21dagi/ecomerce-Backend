CREATE TABLE "support_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"thread_id" uuid NOT NULL,
	"sender" text NOT NULL,
	"body" text NOT NULL,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_chat_messages_sender_check" CHECK ("sender" in ('customer', 'staff')),
	CONSTRAINT "support_chat_messages_body_check" CHECK (char_length("body") between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "support_chat_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"display_name" text DEFAULT 'Guest' NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "support_chat_messages_thread_created_idx" ON "support_chat_messages" ("thread_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "support_chat_threads_customer_key" ON "support_chat_threads" ("customer_id") WHERE "customer_id" is not null;--> statement-breakpoint
CREATE INDEX "support_chat_threads_last_message_idx" ON "support_chat_threads" ("last_message_at");--> statement-breakpoint
ALTER TABLE "support_chat_messages" ADD CONSTRAINT "support_chat_messages_thread_id_support_chat_threads_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "support_chat_threads"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "support_chat_messages" ADD CONSTRAINT "support_chat_messages_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "support_chat_threads" ADD CONSTRAINT "support_chat_threads_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;