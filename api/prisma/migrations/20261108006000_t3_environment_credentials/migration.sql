CREATE TABLE executor_t3_credential_families (
  id uuid PRIMARY KEY, executor_id uuid NOT NULL, environment_id text NOT NULL,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  human_authority jsonb NOT NULL, thread_id text, source_binding text NOT NULL, access text NOT NULL,
  public_base_url text NOT NULL, proof_key_thumbprint text,
  authorization_revision integer NOT NULL, connection_epoch bigint NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at timestamp(3) NOT NULL,
  revoked_at timestamp(3),
  CONSTRAINT executor_t3_credential_families_environment_fkey FOREIGN KEY (executor_id, environment_id)
    REFERENCES executor_t3_environments(executor_id, environment_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT t3_family_bounds CHECK (access IN ('read','execute') AND authorization_revision > 0
    AND connection_epoch >= 0 AND expires_at > created_at AND expires_at <= created_at + interval '8 hours'
    AND (thread_id IS NULL OR length(thread_id) > 0)
    AND (proof_key_thumbprint IS NULL OR proof_key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'))
);
CREATE INDEX executor_t3_credential_families_expires_at_idx ON executor_t3_credential_families(expires_at);
CREATE INDEX executor_t3_credential_families_scope_idx
  ON executor_t3_credential_families(organization_id, team_id, user_id);

CREATE TABLE executor_t3_credentials (
  id uuid PRIMARY KEY, family_id uuid NOT NULL REFERENCES executor_t3_credential_families(id) ON DELETE CASCADE,
  parent_id uuid, kind text NOT NULL, token_hash char(64) NOT NULL UNIQUE, socket_use text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at timestamp(3) NOT NULL,
  consumed_at timestamp(3), revoked_at timestamp(3),
  CONSTRAINT executor_t3_credentials_id_family_id_key UNIQUE (id, family_id),
  CONSTRAINT executor_t3_credentials_parent_id_family_id_fkey FOREIGN KEY (parent_id, family_id)
    REFERENCES executor_t3_credentials(id, family_id) ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT t3_credential_bounds CHECK (kind IN ('bootstrap','access','socket') AND token_hash ~ '^[a-f0-9]{64}$'
    AND expires_at > created_at AND expires_at <= created_at + CASE kind
      WHEN 'bootstrap' THEN interval '60 seconds' WHEN 'access' THEN interval '5 minutes' ELSE interval '30 seconds' END
    AND ((kind = 'socket' AND socket_use IN ('rpc','media')) OR (kind <> 'socket' AND socket_use IS NULL))
    AND ((kind = 'bootstrap' AND parent_id IS NULL) OR (kind <> 'bootstrap' AND parent_id IS NOT NULL)))
);
CREATE INDEX executor_t3_credentials_family_id_expires_at_idx ON executor_t3_credentials(family_id, expires_at);

CREATE TABLE executor_t3_proof_replays (
  thumbprint text NOT NULL, jti_hash char(64) NOT NULL, family_id uuid NOT NULL
    REFERENCES executor_t3_credential_families(id) ON DELETE CASCADE,
  expires_at timestamp(3) NOT NULL,
  PRIMARY KEY (thumbprint,jti_hash),
  CONSTRAINT t3_proof_hash CHECK (thumbprint ~ '^[A-Za-z0-9_-]{43}$' AND jti_hash ~ '^[a-f0-9]{64}$')
);
CREATE INDEX executor_t3_proof_replays_expires_at_idx ON executor_t3_proof_replays(expires_at);

CREATE FUNCTION guard_t3_credential_family() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'revoked_at' - 'proof_key_thumbprint') IS DISTINCT FROM
    (to_jsonb(OLD) - 'revoked_at' - 'proof_key_thumbprint')
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    OR (OLD.proof_key_thumbprint IS NOT NULL AND NEW.proof_key_thumbprint IS DISTINCT FROM OLD.proof_key_thumbprint)
    OR (NEW.proof_key_thumbprint IS DISTINCT FROM OLD.proof_key_thumbprint AND EXISTS (
      SELECT 1 FROM executor_t3_credentials WHERE family_id = OLD.id AND kind <> 'bootstrap'
    )) THEN RAISE EXCEPTION 'T3_CREDENTIAL_FAMILY_IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_credential_family_guard BEFORE UPDATE ON executor_t3_credential_families
  FOR EACH ROW EXECUTE FUNCTION guard_t3_credential_family();

CREATE FUNCTION guard_t3_credential() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE family_expiry timestamp(3); parent_kind text; parent_expiry timestamp(3);
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'consumed_at' - 'revoked_at') IS DISTINCT FROM
      (to_jsonb(OLD) - 'consumed_at' - 'revoked_at')
      OR (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
      OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
      THEN RAISE EXCEPTION 'T3_CREDENTIAL_IMMUTABLE'; END IF;
  END IF;
  SELECT expires_at INTO family_expiry FROM executor_t3_credential_families WHERE id = NEW.family_id;
  IF NEW.expires_at > family_expiry THEN RAISE EXCEPTION 'T3_CREDENTIAL_FAMILY_EXPIRY'; END IF;
  IF NEW.parent_id IS NOT NULL THEN
    SELECT kind, expires_at INTO parent_kind, parent_expiry FROM executor_t3_credentials
      WHERE id = NEW.parent_id AND family_id = NEW.family_id;
    IF (NEW.kind = 'access' AND parent_kind IS DISTINCT FROM 'bootstrap')
      OR (NEW.kind = 'socket' AND parent_kind IS DISTINCT FROM 'access')
      THEN RAISE EXCEPTION 'T3_CREDENTIAL_PARENT_INVALID'; END IF;
    IF NEW.kind = 'socket' AND NEW.expires_at > parent_expiry THEN
      RAISE EXCEPTION 'T3_CREDENTIAL_PARENT_EXPIRY'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_credential_guard BEFORE INSERT OR UPDATE ON executor_t3_credentials
  FOR EACH ROW EXECUTE FUNCTION guard_t3_credential();
