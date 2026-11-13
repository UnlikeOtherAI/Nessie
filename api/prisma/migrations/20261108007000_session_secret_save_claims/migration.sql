-- Save identity only. Raw values, ciphertext, profile and membership copies are forbidden.
CREATE FUNCTION session_secret_target_valid(target_value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  keys text[] := ARRAY['executorId', 'environmentId', 'commandId', 'threadId', 'requestId',
    'turnItemId', 'providerSessionId', 'runtimeGeneration', 'destination', 'destinationRef',
    'fieldId', 'fieldIndex', 'answerIndex'];
  entry record;
BEGIN
  IF jsonb_typeof(target_value) <> 'object' OR NOT (target_value ?& keys)
    OR target_value - keys <> '{}'::jsonb THEN
    RETURN false;
  END IF;
  FOR entry IN SELECT * FROM jsonb_each(target_value) LOOP
    IF entry.key IN ('fieldIndex', 'answerIndex') THEN
      IF jsonb_typeof(entry.value) <> 'number' OR (entry.value #>> '{}') !~ '^[0-9]+$'
        OR (entry.value #>> '{}')::numeric NOT BETWEEN 0 AND 1024 THEN RETURN false; END IF;
    ELSIF jsonb_typeof(entry.value) <> 'string'
      OR length(entry.value #>> '{}') NOT BETWEEN 1 AND 1024 THEN RETURN false;
    END IF;
  END LOOP;
  RETURN target_value->>'destination' IN ('reference', 'file', 'masked-field');
END;
$$;

CREATE TABLE session_secret_save_claims (
  id uuid PRIMARY KEY,
  executor_id uuid NOT NULL,
  environment_id text NOT NULL,
  command_id text NOT NULL,
  field_id text NOT NULL,
  answer_index integer NOT NULL CHECK (answer_index BETWEEN 0 AND 1024),
  target jsonb NOT NULL CHECK (session_secret_target_valid(target)),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  team_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  subject text CHECK (subject IS NULL OR (subject <> '' AND subject = btrim(subject))),
  fingerprint text NOT NULL CHECK (length(fingerprint) <= 1024 AND fingerprint ~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'),
  reference text NOT NULL UNIQUE CHECK (reference ~ '^sec_[0-9a-f]{32}$'),
  vault_reference text NOT NULL UNIQUE,
  secret_id uuid NOT NULL UNIQUE,
  name text NOT NULL CHECK (name = 'SESSION_' || upper(substring(reference FROM 5))),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'saved', 'conflict')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_secret_save_claims_command_field_key
    UNIQUE (executor_id, environment_id, command_id, field_id, answer_index),
  CHECK ((target->>'executorId' = executor_id::text AND target->>'environmentId' = environment_id
    AND target->>'commandId' = command_id AND target->>'fieldId' = field_id
    AND (target->>'answerIndex')::integer = answer_index) IS TRUE)
);
CREATE INDEX session_secret_save_claims_organization_id_idx ON session_secret_save_claims(organization_id);

-- Intentionally no receipt/Secret FK: those records may be removed without losing
-- the tombstone that prevents allocating a second vault object for this command.
-- Receipt existence is checked under a row lock on insertion, not on historical reads.
CREATE FUNCTION session_secret_save_claim_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id) THEN
      RAISE EXCEPTION 'session_secret_claim_retained';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' THEN RAISE EXCEPTION 'session_secret_claim_initial_state'; END IF;
    PERFORM 1 FROM executor_t3_command_receipts r
      JOIN executor_t3_environments e USING (executor_id, environment_id)
      JOIN executors x ON x.id = r.executor_id
      WHERE r.executor_id = NEW.executor_id AND r.environment_id = NEW.environment_id
        AND r.command_id = NEW.command_id AND x.organization_id = NEW.organization_id
        AND NOT e.source_conflict AND r.state <> 'rejected' AND r.vault_persistence_state <> 'not_required'
        AND r.actor_reference #>> '{actor,actorType}' = 'user'
        AND r.actor_reference #>> '{actor,actorId}' = NEW.actor_id::text
        AND r.actor_reference #>> '{tenant,organizationId}' = NEW.organization_id::text
        AND r.actor_reference #>> '{tenant,teamId}' = NEW.team_id::text
        AND (r.actor_reference #>> '{actionContext,uoaIdentity,subject}') IS NOT DISTINCT FROM NEW.subject
      FOR SHARE OF r, e, x;
    IF NOT FOUND THEN RAISE EXCEPTION 'session_secret_claim_command_required'; END IF;
  ELSE
    IF (to_jsonb(NEW) - 'state') IS DISTINCT FROM (to_jsonb(OLD) - 'state')
      OR (OLD.state <> 'pending' AND NEW.state <> OLD.state) THEN
      RAISE EXCEPTION 'session_secret_claim_immutable';
    END IF;
    IF NEW.state = 'saved' AND OLD.state = 'pending' THEN
      PERFORM 1 FROM secrets s WHERE s.id = NEW.secret_id AND s.organization_id = NEW.organization_id
        AND s.reference = NEW.reference AND s.vault_reference = NEW.vault_reference
        AND s.name = NEW.name AND s.scope_type = 'personal' AND s.scope_id = NEW.actor_id
        AND s.created_by_id = NEW.actor_id AND s.owner_uoa_subject IS NOT DISTINCT FROM NEW.subject
        AND s.status = 'active' AND (s.expires_at IS NULL OR s.expires_at > CURRENT_TIMESTAMP)
        FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'session_secret_claim_saved_record_required'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER session_secret_save_claim_guard BEFORE INSERT OR UPDATE OR DELETE ON session_secret_save_claims
  FOR EACH ROW EXECUTE FUNCTION session_secret_save_claim_guard();
