ALTER TABLE "mailbox_share_requests" ADD COLUMN "smtp_challenge_hash" TEXT;
ALTER TABLE "mailbox_send_actions" ADD COLUMN "source_revision" INTEGER;
