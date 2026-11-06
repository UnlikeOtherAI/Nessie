SET lock_timeout = '5s';
SET statement_timeout = '120s';

CREATE TABLE comms_whatsapp_businesses (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  waba_id text NOT NULL UNIQUE CHECK (waba_id ~ '^[1-9][0-9]{4,29}$'),
  parent_account_sid text NOT NULL CHECK (parent_account_sid ~ '^AC[0-9a-fA-F]{32}$'),
  account_sid text UNIQUE CHECK (account_sid ~ '^AC[0-9a-fA-F]{32}$'),
  auth_token_ciphertext text, key_version text,
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','creating','uncertain','ready','failed')),
  create_attempted_at timestamp(3), lease_id uuid, lease_until timestamp(3), checked_at timestamp(3), failure_code text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL,
  UNIQUE (organization_id, team_id, id),
  CHECK ((account_sid IS NULL) = (auth_token_ciphertext IS NULL)),
  CHECK ((auth_token_ciphertext IS NULL) = (key_version IS NULL)),
  CHECK (state <> 'ready' OR account_sid IS NOT NULL),
  CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CHECK (account_sid IS DISTINCT FROM parent_account_sid)
);
CREATE INDEX comms_whatsapp_businesses_state_checked_at_idx ON comms_whatsapp_businesses(state, checked_at);

CREATE TABLE comms_whatsapp_connect_sessions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  phone_number text NOT NULL CHECK (phone_number ~ '^\+[1-9][0-9]{6,14}$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 256),
  locale text NOT NULL DEFAULT 'en-GB' CHECK (locale IN ('en-GB','en-US','cs','de','fr','it','es')),
  state text NOT NULL DEFAULT 'signup' CHECK (state IN ('signup','authorized','registering','cancelled')),
  handoff_hash text UNIQUE, browser_hash text, waba_id text, phone_number_id text,
  authorization_origin jsonb, expires_at timestamp(3) NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL,
  UNIQUE (organization_id, team_id, user_id, idempotency_key),
  CHECK (waba_id IS NULL OR waba_id ~ '^[1-9][0-9]{4,29}$'),
  CHECK (phone_number_id IS NULL OR phone_number_id ~ '^[1-9][0-9]{4,29}$'),
  CHECK ((waba_id IS NULL) = (phone_number_id IS NULL)),
  CHECK (state NOT IN ('authorized','registering') OR waba_id IS NOT NULL)
);
CREATE INDEX comms_whatsapp_connect_sessions_owner_idx
  ON comms_whatsapp_connect_sessions(organization_id, team_id, user_id, created_at);
CREATE INDEX comms_whatsapp_connect_sessions_expires_at_idx ON comms_whatsapp_connect_sessions(expires_at);

CREATE TABLE comms_whatsapp_senders (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, team_id uuid NOT NULL,
  business_id uuid NOT NULL, session_id uuid NOT NULL UNIQUE
    REFERENCES comms_whatsapp_connect_sessions(id) ON DELETE RESTRICT,
  endpoint_id uuid UNIQUE, phone_number text NOT NULL UNIQUE CHECK (phone_number ~ '^\+[1-9][0-9]{6,14}$'),
  provider_sender_sid text UNIQUE CHECK (provider_sender_sid ~ '^XE[0-9a-fA-F]{32}$'),
  provider_status text,
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','creating','uncertain','pending','online','failed')),
  create_attempted_at timestamp(3), lease_id uuid, lease_until timestamp(3), checked_at timestamp(3), failure_code text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL,
  FOREIGN KEY (organization_id, team_id, business_id)
    REFERENCES comms_whatsapp_businesses(organization_id, team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, team_id, endpoint_id)
    REFERENCES comms_endpoints(organization_id, team_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, team_id, endpoint_id),
  CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CHECK (state <> 'online' OR (provider_sender_sid IS NOT NULL AND endpoint_id IS NOT NULL))
);
CREATE INDEX comms_whatsapp_senders_state_checked_at_idx ON comms_whatsapp_senders(state, checked_at);

CREATE FUNCTION protect_comms_whatsapp_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.team_id IS DISTINCT FROM OLD.team_id THEN
    RAISE EXCEPTION 'WhatsApp team binding is immutable';
  END IF;
  IF TG_TABLE_NAME = 'comms_whatsapp_businesses' THEN
    IF NEW.waba_id IS DISTINCT FROM OLD.waba_id OR NEW.parent_account_sid IS DISTINCT FROM OLD.parent_account_sid
       OR (OLD.account_sid IS NOT NULL AND NEW.account_sid IS DISTINCT FROM OLD.account_sid) THEN
      RAISE EXCEPTION 'WhatsApp business binding is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'comms_whatsapp_senders' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id OR NEW.session_id IS DISTINCT FROM OLD.session_id
       OR NEW.phone_number IS DISTINCT FROM OLD.phone_number
       OR (OLD.provider_sender_sid IS NOT NULL AND NEW.provider_sender_sid IS DISTINCT FROM OLD.provider_sender_sid)
       OR (OLD.endpoint_id IS NOT NULL AND NEW.endpoint_id IS DISTINCT FROM OLD.endpoint_id) THEN
      RAISE EXCEPTION 'WhatsApp sender binding is immutable';
    END IF;
  ELSE
    IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.phone_number IS DISTINCT FROM OLD.phone_number OR NEW.display_name IS DISTINCT FROM OLD.display_name
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR (OLD.waba_id IS NOT NULL AND (NEW.waba_id IS DISTINCT FROM OLD.waba_id
         OR NEW.phone_number_id IS DISTINCT FROM OLD.phone_number_id)) THEN
      RAISE EXCEPTION 'WhatsApp signup binding is immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER comms_whatsapp_business_binding BEFORE UPDATE ON comms_whatsapp_businesses
  FOR EACH ROW EXECUTE FUNCTION protect_comms_whatsapp_binding();
CREATE TRIGGER comms_whatsapp_sender_binding BEFORE UPDATE ON comms_whatsapp_senders
  FOR EACH ROW EXECUTE FUNCTION protect_comms_whatsapp_binding();
CREATE TRIGGER comms_whatsapp_signup_binding BEFORE UPDATE ON comms_whatsapp_connect_sessions
  FOR EACH ROW EXECUTE FUNCTION protect_comms_whatsapp_binding();
