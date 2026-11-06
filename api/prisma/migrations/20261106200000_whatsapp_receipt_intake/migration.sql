ALTER TABLE comms_whatsapp_senders ADD CONSTRAINT comms_whatsapp_senders_team_id_key
  UNIQUE (organization_id, team_id, id);

CREATE TABLE comms_whatsapp_receipts (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, team_id uuid NOT NULL, sender_id uuid NOT NULL,
  account_sid text NOT NULL CHECK (account_sid ~ '^AC[0-9a-fA-F]{32}$'),
  message_sid text NOT NULL CHECK (message_sid ~ '^(SM|MM)[0-9a-fA-F]{32}$'),
  kind text NOT NULL CHECK (kind = 'inbound' OR kind IN ('delivery:accepted','delivery:scheduled',
    'delivery:queued','delivery:sending','delivery:sent','delivery:delivered','delivery:read',
    'delivery:undelivered','delivery:failed','delivery:canceled')),
  send_key uuid, fields jsonb NOT NULL, provider_message jsonb, message_id uuid,
  received_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  recovery_queued_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at timestamp(3), processed_at timestamp(3),
  UNIQUE (account_sid, message_sid, kind),
  FOREIGN KEY (organization_id, team_id, sender_id)
    REFERENCES comms_whatsapp_senders(organization_id, team_id, id) ON DELETE RESTRICT,
  CHECK ((provider_message IS NULL) = (verified_at IS NULL)),
  CHECK (processed_at IS NULL OR verified_at IS NOT NULL)
);
CREATE INDEX comms_whatsapp_receipts_sender_processed_idx ON comms_whatsapp_receipts(sender_id, processed_at);
CREATE INDEX comms_whatsapp_receipts_processed_at_recovery_queued_at_idx
  ON comms_whatsapp_receipts(processed_at, recovery_queued_at);

CREATE FUNCTION protect_comms_whatsapp_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.organization_id, NEW.team_id, NEW.sender_id, NEW.account_sid, NEW.message_sid, NEW.kind,
    NEW.send_key, NEW.fields, NEW.received_at) IS DISTINCT FROM
    ROW(OLD.organization_id, OLD.team_id, OLD.sender_id, OLD.account_sid, OLD.message_sid, OLD.kind,
    OLD.send_key, OLD.fields, OLD.received_at)
    OR (OLD.verified_at IS NOT NULL AND ROW(NEW.provider_message, NEW.verified_at) IS DISTINCT FROM
      ROW(OLD.provider_message, OLD.verified_at))
    OR (OLD.processed_at IS NOT NULL AND ROW(NEW.message_id, NEW.processed_at) IS DISTINCT FROM
      ROW(OLD.message_id, OLD.processed_at)) THEN
    RAISE EXCEPTION 'WhatsApp receipt evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER comms_whatsapp_receipt_binding BEFORE UPDATE ON comms_whatsapp_receipts
  FOR EACH ROW EXECUTE FUNCTION protect_comms_whatsapp_receipt();
