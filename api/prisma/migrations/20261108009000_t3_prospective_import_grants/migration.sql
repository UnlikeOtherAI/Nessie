-- Explicit prospective import authority; no claim of original authorship or original-copy provenance.
CREATE TABLE executor_t3_issuer_offers (
  id uuid PRIMARY KEY, executor_id uuid NOT NULL REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  key_id text NOT NULL, offer jsonb NOT NULL, digest text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX executor_t3_issuer_offers_executor_id_expires_at_idx ON executor_t3_issuer_offers(executor_id, expires_at);
CREATE TABLE executor_t3_import_issuers (
  id uuid PRIMARY KEY, request_id uuid NOT NULL,
  executor_id uuid NOT NULL REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  subject text NOT NULL, external_org_id text NOT NULL, external_team_id text NOT NULL,
  environment_id text NOT NULL, physical_root_key text NOT NULL, admitted_root_key text NOT NULL,
  database_identity text NOT NULL, environment_identity text NOT NULL,
  key_id text NOT NULL, public_key text NOT NULL, challenge jsonb NOT NULL, challenge_digest text NOT NULL,
  executor_revision integer NOT NULL, local_proof_digest text, approved_at timestamptz, revoked_at timestamptz,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT executor_t3_import_issuers_request_key UNIQUE(executor_id, user_id, team_id, request_id),
  FOREIGN KEY(executor_id, environment_id, physical_root_key)
    REFERENCES executor_t3_source_roots(executor_id, environment_id, physical_root_key) ON DELETE CASCADE,
  CHECK (approved_at IS NULL OR local_proof_digest IS NOT NULL)
);
CREATE INDEX executor_t3_import_issuers_recipient_idx ON executor_t3_import_issuers(organization_id,team_id,subject);
CREATE TABLE executor_t3_import_grants (
  id uuid PRIMARY KEY, request_id uuid NOT NULL,
  issuer_enrollment_id uuid NOT NULL REFERENCES executor_t3_import_issuers(id) ON DELETE CASCADE ON UPDATE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  subject text NOT NULL, external_org_id text NOT NULL, external_team_id text NOT NULL,
  executor_id uuid NOT NULL REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  environment_id text NOT NULL, physical_root_key text NOT NULL, admitted_root_key text NOT NULL,
  database_identity text NOT NULL, environment_identity text NOT NULL, capture_generation text NOT NULL,
  generation uuid NOT NULL, executor_revision integer NOT NULL, connection_epoch bigint NOT NULL,
  selection jsonb NOT NULL, challenge jsonb NOT NULL, challenge_digest text NOT NULL,
  challenge_expires_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  accepted_baseline text NOT NULL DEFAULT 'not_attested_by_original_source', human_authority jsonb NOT NULL,
  source_owner_generation text, local_approval_id text UNIQUE, local_receipt_digest text, local_consumption_id text,
  consumed_at timestamptz, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (executor_id, environment_id, physical_root_key)
    REFERENCES executor_t3_source_roots(executor_id, environment_id, physical_root_key) ON DELETE CASCADE,
  CONSTRAINT executor_t3_import_grants_request_key UNIQUE(executor_id, user_id, team_id, request_id),
  CHECK (accepted_baseline = 'not_attested_by_original_source'),
  CHECK (challenge_expires_at > created_at AND challenge_expires_at <= created_at + interval '5 minutes'),
  CHECK (expires_at > created_at AND expires_at <= challenge_expires_at),
  CHECK (selection->>'kind' IN ('whole_source', 'threads')),
  CHECK ((consumed_at IS NULL AND source_owner_generation IS NULL AND local_approval_id IS NULL
    AND local_receipt_digest IS NULL AND local_consumption_id IS NULL)
    OR (consumed_at IS NOT NULL AND source_owner_generation IS NOT NULL
    AND local_approval_id IS NOT NULL AND local_receipt_digest IS NOT NULL AND local_consumption_id IS NOT NULL))
);
CREATE INDEX executor_t3_import_grants_recipient_idx ON executor_t3_import_grants(organization_id, team_id, subject);
CREATE TABLE executor_t3_import_read_leases (
  id uuid PRIMARY KEY, grant_id uuid NOT NULL REFERENCES executor_t3_import_grants(id) ON DELETE CASCADE ON UPDATE CASCADE,
  token_digest text NOT NULL UNIQUE, purpose text NOT NULL CHECK (purpose IN ('capture', 'read', 'catalog', 'publish')),
  thread_ids text[] NOT NULL, project_ids text[] NOT NULL, human_authority jsonb NOT NULL, connection_epoch bigint NOT NULL,
  expires_at timestamptz NOT NULL, local_checked_at timestamptz, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '60 seconds')
);
CREATE INDEX executor_t3_import_read_leases_grant_idx ON executor_t3_import_read_leases(grant_id, expires_at);
CREATE TABLE executor_t3_import_verifications (
  id uuid PRIMARY KEY, grant_id uuid NOT NULL REFERENCES executor_t3_import_grants(id) ON DELETE CASCADE ON UPDATE CASCADE,
  lease_id uuid, operation text NOT NULL CHECK(operation IN ('consume','recheck','revoke')),
  challenge jsonb NOT NULL, expires_at timestamptz NOT NULL, consumed_at timestamptz, proof_digest text,
  CHECK ((consumed_at IS NULL) = (proof_digest IS NULL)),
  CHECK ((operation = 'recheck') = (lease_id IS NOT NULL))
);
CREATE INDEX executor_t3_import_verifications_grant_idx ON executor_t3_import_verifications(grant_id,expires_at);
ALTER TABLE executor_host_sessions ADD COLUMN import_grant_id uuid REFERENCES executor_t3_import_grants(id) ON DELETE CASCADE ON UPDATE CASCADE;
CREATE FUNCTION fence_retained_import_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.import_grant_id IS DISTINCT FROM OLD.import_grant_id THEN
    RAISE EXCEPTION 'retained import session basis immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_session_fence BEFORE UPDATE ON executor_host_sessions
  FOR EACH ROW EXECUTE FUNCTION fence_retained_import_session();

CREATE FUNCTION fence_retained_import_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['consumed_at','source_owner_generation','local_approval_id','local_receipt_digest','local_consumption_id','revoked_at'])
    IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['consumed_at','source_owner_generation','local_approval_id','local_receipt_digest','local_consumption_id','revoked_at'])
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    OR (OLD.consumed_at IS NOT NULL AND ROW(NEW.consumed_at, NEW.source_owner_generation,
      NEW.local_approval_id, NEW.local_receipt_digest, NEW.local_consumption_id) IS DISTINCT FROM ROW(OLD.consumed_at,
      OLD.source_owner_generation, OLD.local_approval_id, OLD.local_receipt_digest, OLD.local_consumption_id))
    OR (OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL AND
      (OLD.revoked_at IS NOT NULL OR OLD.challenge_expires_at <= clock_timestamp())) THEN
    RAISE EXCEPTION 'retained import grant immutable or expired';
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    UPDATE executor_t3_import_read_leases SET revoked_at = NEW.revoked_at
      WHERE grant_id = OLD.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_grant_fence BEFORE UPDATE ON executor_t3_import_grants
  FOR EACH ROW EXECUTE FUNCTION fence_retained_import_grant();

CREATE FUNCTION fence_retained_import_lease() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['revoked_at','local_checked_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['revoked_at','local_checked_at'])
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    OR (OLD.local_checked_at IS NOT NULL AND (NEW.local_checked_at IS NULL OR NEW.local_checked_at < OLD.local_checked_at))
    OR (NEW.local_checked_at IS DISTINCT FROM OLD.local_checked_at AND
      (OLD.revoked_at IS NOT NULL OR OLD.expires_at <= clock_timestamp() OR NEW.local_checked_at > clock_timestamp())) THEN
    RAISE EXCEPTION 'retained import lease immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_lease_fence BEFORE UPDATE ON executor_t3_import_read_leases
  FOR EACH ROW EXECUTE FUNCTION fence_retained_import_lease();

CREATE FUNCTION fence_retained_import_issuer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['local_proof_digest','approved_at','revoked_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['local_proof_digest','approved_at','revoked_at'])
    OR (OLD.local_proof_digest IS NOT NULL AND NEW.local_proof_digest IS DISTINCT FROM OLD.local_proof_digest)
    OR (OLD.approved_at IS NOT NULL AND NEW.approved_at IS DISTINCT FROM OLD.approved_at)
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    OR (NEW.approved_at IS DISTINCT FROM OLD.approved_at AND
      (OLD.revoked_at IS NOT NULL OR OLD.expires_at <= clock_timestamp() OR NEW.local_proof_digest IS NULL)) THEN
    RAISE EXCEPTION 'retained issuer immutable or expired';
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    UPDATE executor_t3_import_grants SET revoked_at = NEW.revoked_at
      WHERE issuer_enrollment_id = OLD.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_issuer_fence BEFORE UPDATE ON executor_t3_import_issuers
  FOR EACH ROW EXECUTE FUNCTION fence_retained_import_issuer();

CREATE FUNCTION fence_retained_import_verification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['consumed_at','proof_digest']) IS DISTINCT FROM
      (to_jsonb(OLD) - ARRAY['consumed_at','proof_digest'])
    OR (OLD.consumed_at IS NOT NULL AND ROW(NEW.consumed_at,NEW.proof_digest)
      IS DISTINCT FROM ROW(OLD.consumed_at,OLD.proof_digest))
    OR (OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL AND OLD.expires_at <= clock_timestamp()) THEN
    RAISE EXCEPTION 'retained verification immutable or expired';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_verification_fence BEFORE UPDATE ON executor_t3_import_verifications
  FOR EACH ROW EXECUTE FUNCTION fence_retained_import_verification();

-- Permanent withdrawal on identity/custody changes, including change-and-restore
-- without an intervening read. Deleting a referenced row cascades, never revives a grant.
CREATE FUNCTION invalidate_retained_import_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    IF NEW.uoa_sub IS DISTINCT FROM OLD.uoa_sub THEN
      UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp() WHERE user_id = OLD.id AND revoked_at IS NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'teams' THEN
    IF ROW(NEW.external_org_id, NEW.external_team_id, NEW.project_id)
        IS DISTINCT FROM ROW(OLD.external_org_id, OLD.external_team_id, OLD.project_id) THEN
      UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp() WHERE team_id = OLD.id AND revoked_at IS NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'organizations' THEN
    IF NEW.external_org_id IS DISTINCT FROM OLD.external_org_id THEN
      UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp()
        WHERE organization_id = OLD.id AND revoked_at IS NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_user_changed AFTER UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_identity();
CREATE TRIGGER executor_t3_import_team_changed AFTER UPDATE ON teams
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_identity();
CREATE TRIGGER executor_t3_import_org_changed AFTER UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_identity();

CREATE FUNCTION invalidate_retained_import_executor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.authorization_revision, NEW.pairing_owner_user_id, NEW.pairing_team_id, NEW.pairing_uoa_identity,
    NEW.machine_public_key, NEW.organization_id, NEW.removed_at)
    IS DISTINCT FROM ROW(OLD.authorization_revision, OLD.pairing_owner_user_id, OLD.pairing_team_id,
      OLD.pairing_uoa_identity, OLD.machine_public_key, OLD.organization_id, OLD.removed_at)
    OR NEW.status = 'revoked' THEN
    UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp()
      WHERE executor_id = OLD.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_executor_changed AFTER UPDATE ON executors
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_executor();

CREATE FUNCTION invalidate_retained_import_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'executor_t3_source_root_aliases' THEN
    IF TG_OP = 'DELETE' THEN
      UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp()
        WHERE executor_id = OLD.executor_id AND admitted_root_key = OLD.admitted_root_key AND revoked_at IS NULL;
      RETURN OLD;
    ELSIF NEW IS DISTINCT FROM OLD THEN
      UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp()
        WHERE executor_id = OLD.executor_id AND admitted_root_key = OLD.admitted_root_key AND revoked_at IS NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'executor_t3_environments' THEN
    IF NEW.source_conflict THEN
      UPDATE executor_t3_import_issuers SET revoked_at = clock_timestamp()
        WHERE executor_id = OLD.executor_id AND environment_id = OLD.environment_id AND revoked_at IS NULL;
    END IF;
  ELSE
    IF NEW.capture_generation IS DISTINCT FROM OLD.capture_generation THEN
      UPDATE executor_t3_import_grants SET revoked_at = clock_timestamp()
        WHERE executor_id = OLD.executor_id AND physical_root_key = OLD.physical_root_key AND revoked_at IS NULL
          AND capture_generation IS DISTINCT FROM NEW.capture_generation;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_t3_import_alias_deleted BEFORE DELETE ON executor_t3_source_root_aliases
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_source();
CREATE TRIGGER executor_t3_import_alias_changed AFTER UPDATE ON executor_t3_source_root_aliases
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_source();
CREATE TRIGGER executor_t3_import_source_conflict AFTER UPDATE ON executor_t3_environments
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_source();
CREATE TRIGGER executor_t3_import_capture_changed AFTER UPDATE ON executor_t3_source_roots
  FOR EACH ROW EXECUTE FUNCTION invalidate_retained_import_source();
