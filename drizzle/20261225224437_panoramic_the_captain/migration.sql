ALTER TYPE "payment_method" ADD VALUE 'CBE' BEFORE 'BANK_TRANSFER';--> statement-breakpoint
ALTER TABLE "bank_receipts" ALTER COLUMN "media_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_receipts" ADD CONSTRAINT "bank_receipts_proof_check" CHECK ("media_id" is not null or "transfer_reference" is not null);