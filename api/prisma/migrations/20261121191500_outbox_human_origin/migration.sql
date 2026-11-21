-- A person's stable subject survives departure from the team and deletion of a local account.
ALTER TABLE outbox_items
  ALTER COLUMN request_id DROP NOT NULL,
  ALTER COLUMN agent_body DROP NOT NULL,
  ADD COLUMN prepared_by_user_id UUID,
  ADD COLUMN prepare_key UUID,
  ADD COLUMN prepare_digest TEXT,
  ADD CONSTRAINT outbox_item_origin CHECK (
    (request_id IS NOT NULL AND agent_body IS NOT NULL
     AND num_nonnulls(prepared_by_user_id, prepare_key, prepare_digest) = 0
     AND num_nonnulls(followup_conversation_id, followup_stream_id, followup_anchor_message_id,
                      followup_conversation_revision, followup_send_fence_revision) IN (0, 5))
    OR
    (request_id IS NULL AND agent_body IS NULL AND agent_subject IS NULL AND prepared_in_run_id IS NULL
     AND num_nonnulls(prepared_by_user_id, prepare_key, prepare_digest, followup_conversation_id,
                      followup_stream_id, followup_anchor_message_id, followup_conversation_revision,
                      followup_send_fence_revision) = 8)
  ) NOT VALID;
ALTER TABLE outbox_items VALIDATE CONSTRAINT outbox_item_origin;

CREATE UNIQUE INDEX outbox_human_prepare_key ON outbox_items(team_id, prepared_by_user_id, prepare_key);
