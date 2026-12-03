ALTER TABLE comms_streams ADD COLUMN apple_closed_at TIMESTAMP(3), ADD COLUMN apple_event_at TIMESTAMP(3);

CREATE UNIQUE INDEX comms_apple_business_owner ON comms_endpoints(external_account_id)
  WHERE provider = 'apple_business';

ALTER TABLE outbox_items DROP CONSTRAINT outbox_items_channel_check,
  ADD COLUMN apple_reply_claim_key UUID,
  ADD CONSTRAINT outbox_items_channel_check CHECK (channel IN ('email', 'sms', 'apple_business')),
  ADD CONSTRAINT outbox_apple_reply_binding CHECK (channel <> 'apple_business' OR
    (followup_conversation_id IS NOT NULL AND (status <> 'sending' OR
      (apple_reply_claim_key IS NOT NULL AND apple_reply_claim_key = send_key))));
