ALTER TABLE agents ADD COLUMN context_learning_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE agents ADD COLUMN active_context_policy_revision TEXT;
CREATE TABLE context_policy_experiments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  root_run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','failed','candidate','approved')),
  config JSONB NOT NULL, fixtures JSONB NOT NULL, training_run_ids JSONB NOT NULL,
  receipts JSONB NOT NULL DEFAULT '[]', admitted_trials INTEGER NOT NULL DEFAULT 0 CHECK (admitted_trials >= 0),
  gate_receipts JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX context_policy_experiments_agent_created ON context_policy_experiments(agent_id,created_at DESC);
CREATE TABLE agent_context_policy_revisions (
  revision TEXT PRIMARY KEY, agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  parent_revision TEXT, status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','active','retired')),
  policy JSONB NOT NULL, policy_hash TEXT NOT NULL,
  experiment_id UUID NOT NULL REFERENCES context_policy_experiments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agent_context_policy_revisions_agent_status ON agent_context_policy_revisions(agent_id,status);
CREATE FUNCTION context_policy_revision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.revision IS DISTINCT FROM OLD.revision OR NEW.policy IS DISTINCT FROM OLD.policy
    OR NEW.policy_hash IS DISTINCT FROM OLD.policy_hash OR NEW.parent_revision IS DISTINCT FROM OLD.parent_revision
    OR NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.team_id IS DISTINCT FROM OLD.team_id OR NEW.experiment_id IS DISTINCT FROM OLD.experiment_id THEN
    RAISE EXCEPTION 'Context policy revision content and lineage are immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION context_policy_revision_immutable() FROM PUBLIC;
CREATE TRIGGER context_policy_revision_immutable BEFORE UPDATE ON agent_context_policy_revisions
FOR EACH ROW EXECUTE FUNCTION context_policy_revision_immutable();

CREATE OR REPLACE FUNCTION capture_run_context_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  admitted_strategy TEXT;
  admitted_revision TEXT;
BEGIN
  IF NEW.topic = 'run.execute' AND NEW.payload ? 'runId' THEN
    SELECT COALESCE(r.context_strategy, inherited.context_strategy,
      CASE WHEN inherited.id IS NOT NULL OR a.system_managed THEN 'standard' ELSE a.context_strategy END),
      COALESCE(r.context_policy_revision, inherited.context_policy_revision)
      INTO admitted_strategy, admitted_revision
    FROM runs r JOIN agents a ON a.id = r.agent_id
    LEFT JOIN agent_delegations d ON d.id = r.delegation_invocation_id
      AND d.organization_id = a.organization_id AND d.target_agent_id = r.agent_id
    LEFT JOIN runs inherited ON inherited.id = COALESCE(r.continuation_of_run_id, r.restart_of_run_id, d.parent_run_id)
    WHERE r.id = (NEW.payload->>'runId')::uuid;
    IF admitted_strategy IS NOT NULL THEN
      admitted_revision := COALESCE(admitted_revision,
        CASE WHEN admitted_strategy = 'standard' THEN 'standard:1' ELSE (SELECT COALESCE(a.active_context_policy_revision,'agent-managed:1') FROM agents a JOIN runs source ON source.agent_id=a.id WHERE source.id=(NEW.payload->>'runId')::uuid) END);
      UPDATE runs SET context_strategy = admitted_strategy, context_policy_revision = admitted_revision
        WHERE id = (NEW.payload->>'runId')::uuid
          AND (context_strategy IS NULL OR context_policy_revision IS NULL);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE UNIQUE INDEX agent_context_policy_revision_experiment ON agent_context_policy_revisions(experiment_id);
