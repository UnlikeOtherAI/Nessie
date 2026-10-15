-- Allocation of a legacy mailbox was already explicit opt-in. Preserve its
-- active send-policy gated service; the two defaults stay off for new rows.
UPDATE "agent_mailboxes" SET "enabled" = true, "can_send" = true
  WHERE "status" = 'active' AND "retired_at" IS NULL AND "deleted_at" IS NULL;
