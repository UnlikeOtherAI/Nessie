ALTER TABLE "sms_receipts"
  ADD COLUMN "sender_admission_status" TEXT,
  ADD COLUMN "sender_subject" TEXT,
  ADD COLUMN "sender_token_version" INTEGER,
  ADD COLUMN "sender_access_scope" TEXT,
  ADD COLUMN "personal_owner_sub" TEXT,
  ADD COLUMN "denial_reply_claimed_at" TIMESTAMP(3);
