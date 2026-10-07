ALTER TABLE agents ADD COLUMN context_strategy TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE agents ADD CONSTRAINT agents_context_strategy_check
  CHECK (context_strategy IN ('standard', 'agent_managed'));

ALTER TABLE runs ADD COLUMN context_strategy TEXT;
ALTER TABLE runs ADD COLUMN context_policy_revision TEXT;
ALTER TABLE runs ADD COLUMN context_view_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN context_view JSONB;
CREATE TABLE run_context_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes >= 0),
  metadata_bytes INTEGER NOT NULL DEFAULT 0 CHECK (metadata_bytes >= 0),
  payload BYTEA NOT NULL, sources JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(run_id, content_hash)
);
ALTER TABLE runs ADD CONSTRAINT runs_context_strategy_check
  CHECK (context_strategy IS NULL OR context_strategy IN ('standard', 'agent_managed'));
ALTER TABLE runs ADD CONSTRAINT runs_context_view_revision_check CHECK (context_view_revision >= 0);

-- Capture at the existing queue admission boundary, including legacy writers.
-- A continuation inherits its admitted policy rather than rereading agent settings.
CREATE FUNCTION capture_run_context_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.topic = 'run.execute' AND NEW.payload ? 'runId' THEN
    UPDATE runs r SET
      context_strategy = COALESCE(r.context_strategy, inherited.context_strategy,
        CASE WHEN r.continuation_of_run_id IS NOT NULL THEN 'standard'
          WHEN a.system_managed THEN 'standard' ELSE a.context_strategy END),
      context_policy_revision = COALESCE(r.context_policy_revision, inherited.context_policy_revision,
        CASE WHEN r.continuation_of_run_id IS NOT NULL OR a.system_managed
          OR COALESCE(r.context_strategy, a.context_strategy) = 'standard'
          THEN 'standard:1' ELSE 'agent-managed:1' END)
    FROM agents a LEFT JOIN runs inherited ON inherited.id = (
      SELECT previous.continuation_of_run_id FROM runs previous WHERE previous.id = (NEW.payload->>'runId')::uuid
    )
    WHERE r.id = (NEW.payload->>'runId')::uuid AND a.id = r.agent_id
      AND (r.context_strategy IS NULL OR r.context_policy_revision IS NULL);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION capture_run_context_policy() FROM PUBLIC;
CREATE TRIGGER run_context_policy_admission BEFORE INSERT ON queue_jobs
  FOR EACH ROW EXECUTE FUNCTION capture_run_context_policy();

CREATE FUNCTION refuse_run_context_policy_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.context_strategy IS NOT NULL AND NEW.context_strategy IS DISTINCT FROM OLD.context_strategy)
    OR (OLD.context_policy_revision IS NOT NULL
      AND NEW.context_policy_revision IS DISTINCT FROM OLD.context_policy_revision) THEN
    RAISE EXCEPTION 'Admitted run context policy is immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION refuse_run_context_policy_change() FROM PUBLIC;
CREATE TRIGGER run_context_policy_immutable BEFORE UPDATE OF context_strategy, context_policy_revision ON runs
  FOR EACH ROW EXECUTE FUNCTION refuse_run_context_policy_change();
