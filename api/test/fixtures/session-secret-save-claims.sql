-- T13 proposed metadata contract. T01 must land an additive production migration.
-- No secret bytes/ciphertext, copied profiles or membership data belong here.
CREATE TABLE session_secret_save_claims (
  id uuid PRIMARY KEY,
  executor_id uuid NOT NULL,
  environment_id text NOT NULL,
  command_id text NOT NULL,
  field_id text NOT NULL,
  answer_index integer NOT NULL CHECK (answer_index BETWEEN 0 AND 1024),
  target jsonb NOT NULL CHECK (jsonb_typeof(target) = 'object'),
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  subject text CHECK (subject IS NULL OR (subject <> '' AND subject = btrim(subject))),
  fingerprint text NOT NULL,
  reference text NOT NULL UNIQUE CHECK (reference ~ '^sec_[0-9a-f]{32}$'),
  vault_reference text NOT NULL UNIQUE,
  secret_id uuid NOT NULL UNIQUE,
  name text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'saved', 'conflict')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (executor_id, environment_id, command_id, field_id, answer_index),
  FOREIGN KEY (executor_id, environment_id, command_id)
    REFERENCES executor_t3_command_receipts (executor_id, environment_id, command_id) ON DELETE RESTRICT,
  CHECK (target->>'executorId' = executor_id::text AND target->>'environmentId' = environment_id
    AND target->>'commandId' = command_id AND target->>'fieldId' = field_id
    AND (target->>'answerIndex')::integer = answer_index)
);

CREATE FUNCTION session_secret_save_claim_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'session_secret_claim_retained';
  END IF;
  IF (to_jsonb(NEW) - 'state') IS DISTINCT FROM (to_jsonb(OLD) - 'state')
    OR (OLD.state <> 'pending' AND NEW.state <> OLD.state) THEN
    RAISE EXCEPTION 'session_secret_claim_immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER session_secret_save_claim_immutable BEFORE UPDATE OR DELETE ON session_secret_save_claims
  FOR EACH ROW EXECUTE FUNCTION session_secret_save_claim_immutable();
