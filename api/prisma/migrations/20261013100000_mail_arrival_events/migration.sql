-- Events accelerate reads; every mailbox retains a periodic recovery check.
ALTER TABLE "mailbox_connections"
  ADD COLUMN "poll_interval_minutes" INTEGER,
  ADD COLUMN "event_claim_id" UUID,
  ADD COLUMN "event_lease_until" TIMESTAMP(3),
  ADD COLUMN "event_retry_at" TIMESTAMP(3),
  ADD COLUMN "event_mode" TEXT,
  ADD COLUMN "last_mail_check_at" TIMESTAMP(3),
  ADD COLUMN "last_mail_reconciled_at" TIMESTAMP(3),
  ADD COLUMN "mail_status" TEXT,
  ADD CONSTRAINT "mailbox_poll_interval" CHECK ("poll_interval_minutes" BETWEEN 1 AND 1440);
ALTER TABLE "comms_connections"
  ADD COLUMN "poll_interval_minutes" INTEGER,
  ADD COLUMN "last_mail_reconciled_at" TIMESTAMP(3),
  ADD COLUMN "sync_claim_id" UUID,
  ADD COLUMN "sync_lease_until" TIMESTAMP(3),
  ADD CONSTRAINT "comms_poll_interval" CHECK ("poll_interval_minutes" BETWEEN 1 AND 1440);
CREATE INDEX "mailbox_event_retry_idx" ON "mailbox_connections" ("status", "event_retry_at");
ALTER TABLE "comms_endpoints" ADD COLUMN "last_reconciled_at" TIMESTAMP(3);

-- Native mail remains at its provider. Preserve replay identities/checkpoints,
-- remove old duplicated mail content; Slack and other event kinds stay intact.
UPDATE "comms_events" SET
  "sender_external_id" = NULL, "sender_display_name" = NULL, "sender_email" = NULL,
  "participants" = '[]'::jsonb, "subject" = NULL, "content_text" = NULL, "content_html" = NULL,
  "attachments" = '[]'::jsonb, "mentions" = '[]'::jsonb, "reactions" = '[]'::jsonb,
  "source_url" = NULL, "raw_payload_ref" = NULL
WHERE "provider" IN ('google', 'microsoft') AND "event_type" IN ('message.created', 'message.deleted');
