-- Pin one coherent strategy/revision pair at the canonical queue admission boundary.
-- Restarts and delegated children retain the actual admitted parent's choice.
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
        CASE WHEN admitted_strategy = 'standard' THEN 'standard:1' ELSE 'agent-managed:1' END);
      UPDATE runs SET context_strategy = admitted_strategy, context_policy_revision = admitted_revision
        WHERE id = (NEW.payload->>'runId')::uuid
          AND (context_strategy IS NULL OR context_policy_revision IS NULL);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
