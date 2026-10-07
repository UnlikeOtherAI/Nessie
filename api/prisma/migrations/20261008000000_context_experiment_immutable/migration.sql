CREATE FUNCTION context_experiment_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.team_id IS DISTINCT FROM OLD.team_id OR NEW.root_run_id IS DISTINCT FROM OLD.root_run_id
    OR NEW.config IS DISTINCT FROM OLD.config OR NEW.fixtures IS DISTINCT FROM OLD.fixtures
    OR NEW.training_run_ids IS DISTINCT FROM OLD.training_run_ids
    OR (OLD.gate_receipts->'developmentUsage' IS NOT NULL
      AND NEW.gate_receipts->'developmentUsage' IS DISTINCT FROM OLD.gate_receipts->'developmentUsage') THEN
    RAISE EXCEPTION 'Context experiment configuration, training and development scope are immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION context_experiment_immutable() FROM PUBLIC;
CREATE TRIGGER context_experiment_immutable BEFORE UPDATE ON context_policy_experiments
FOR EACH ROW EXECUTE FUNCTION context_experiment_immutable();
