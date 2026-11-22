-- Keep the reviewed binding if its source disappears. A missing anchor must refuse dispatch.
ALTER TABLE outbox_items
  ADD COLUMN followup_conversation_id UUID,
  ADD COLUMN followup_stream_id UUID,
  ADD COLUMN followup_anchor_message_id UUID,
  ADD COLUMN followup_conversation_revision INTEGER,
  ADD COLUMN followup_send_fence_revision INTEGER,
  ADD CONSTRAINT outbox_followup_binding CHECK (
    num_nonnulls(followup_conversation_id, followup_stream_id, followup_anchor_message_id,
      followup_conversation_revision, followup_send_fence_revision) IN (0, 5)
  );

-- A worker from before this migration can still consume a scheduled job.
-- Refuse its first-message claim before either transport can contact a provider.
CREATE FUNCTION enforce_outbox_followup_thread() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM outbox_items i WHERE i.send_key = NEW.client_request_id
      AND i.followup_conversation_id IS NOT NULL
      AND (i.status <> 'sending' OR
        ROW(i.followup_conversation_id, i.followup_stream_id, i.followup_anchor_message_id)
        IS DISTINCT FROM ROW(NEW.conversation_id, NEW.stream_id, NEW.reply_to_message_id))
  ) THEN
    RAISE EXCEPTION 'Outbox follow-up claim does not match the reviewed thread';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER outbox_followup_thread BEFORE INSERT ON comms_messages
  FOR EACH ROW WHEN (NEW.kind = 'outbound' AND NEW.client_request_id IS NOT NULL)
  EXECUTE FUNCTION enforce_outbox_followup_thread();
