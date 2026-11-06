ALTER TABLE comms_whatsapp_receipts ADD COLUMN notification_key text NOT NULL DEFAULT 'sender';
UPDATE comms_whatsapp_receipts SET notification_key = send_key::text WHERE send_key IS NOT NULL;
ALTER TABLE comms_whatsapp_receipts
  DROP CONSTRAINT comms_whatsapp_receipts_account_sid_message_sid_kind_key,
  ADD CONSTRAINT comms_whatsapp_receipts_notification_key
    UNIQUE (account_sid, message_sid, kind, notification_key),
  ADD CONSTRAINT comms_whatsapp_receipts_notification_binding
    CHECK ((send_key IS NULL AND notification_key = 'sender') OR
      (send_key IS NOT NULL AND notification_key = send_key::text));

CREATE OR REPLACE FUNCTION protect_comms_whatsapp_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.organization_id, NEW.team_id, NEW.sender_id, NEW.account_sid, NEW.message_sid, NEW.kind,
    NEW.send_key, NEW.notification_key, NEW.fields, NEW.received_at) IS DISTINCT FROM
    ROW(OLD.organization_id, OLD.team_id, OLD.sender_id, OLD.account_sid, OLD.message_sid, OLD.kind,
    OLD.send_key, OLD.notification_key, OLD.fields, OLD.received_at)
    OR (OLD.verified_at IS NOT NULL AND ROW(NEW.provider_message, NEW.verified_at) IS DISTINCT FROM
      ROW(OLD.provider_message, OLD.verified_at))
    OR (OLD.processed_at IS NOT NULL AND ROW(NEW.message_id, NEW.processed_at) IS DISTINCT FROM
      ROW(OLD.message_id, OLD.processed_at)) THEN
    RAISE EXCEPTION 'WhatsApp receipt evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
