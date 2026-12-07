-- Universal 15-second Undo Send columns on mailbox_send_actions and Microsoft
-- Graph draft/send state table (zero email body persistence outside an active
-- short-lived encrypted held envelope cleared on send or cancel).
ALTER TABLE "mailbox_send_actions"
  ADD COLUMN IF NOT EXISTS "send_after" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "held_ciphertext" TEXT;

CREATE INDEX IF NOT EXISTS "mailbox_send_actions_state_send_after_idx"
  ON "mailbox_send_actions"("state", "send_after");

CREATE TABLE IF NOT EXISTS "microsoft_draft_actions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "provider_draft_id" TEXT,
  "client_request_id" UUID,
  "provider_thread_id" TEXT,
  "content_fingerprint" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "state" "GmailDraftActionState" NOT NULL DEFAULT 'draft',
  "message_id" UUID,
  "send_after" TIMESTAMP(3),
  "held_human_send_fingerprint" TEXT,
  "claimed_at" TIMESTAMP(3),
  "sent_at" TIMESTAMP(3),
  "sent_message_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "microsoft_draft_actions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "microsoft_draft_actions_connection_id_provider_draft_id_key"
  ON "microsoft_draft_actions"("connection_id", "provider_draft_id");

CREATE UNIQUE INDEX IF NOT EXISTS "microsoft_draft_actions_connection_id_client_request_id_key"
  ON "microsoft_draft_actions"("connection_id", "client_request_id");

CREATE INDEX IF NOT EXISTS "microsoft_draft_actions_organization_id_owner_user_id_state_idx"
  ON "microsoft_draft_actions"("organization_id", "owner_user_id", "state");

CREATE INDEX IF NOT EXISTS "microsoft_draft_actions_state_send_after_idx"
  ON "microsoft_draft_actions"("state", "send_after");

ALTER TABLE "microsoft_draft_actions"
  ADD CONSTRAINT "microsoft_draft_actions_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "microsoft_draft_actions"
  ADD CONSTRAINT "microsoft_draft_actions_connection_id_fkey"
  FOREIGN KEY ("connection_id") REFERENCES "comms_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
