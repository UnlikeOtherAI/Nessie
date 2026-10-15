-- This new migration precedes actor repair on fresh upgrades so requester
-- provenance survives rewriting a legacy execution job. No committed migration
-- is modified. The trigger also preserves concurrent old-version enqueues.
ALTER TABLE workflow_runs ADD COLUMN admission_actor_context jsonb;

UPDATE workflow_runs r SET admission_actor_context = (
  SELECT q.payload->'actorContext' FROM queue_jobs q
  WHERE q.topic = 'workflow.run.execute' AND q.payload->>'workflowRunId' = r.id::text
    AND q.payload->'actorContext'->'actor'->>'actorId' = COALESCE(r.retried_by_actor_id, r.started_by_actor_id)
    AND q.payload->'actorContext'->'actor'->>'actorType' = COALESCE(r.retried_by_actor_type, r.started_by_actor_type)
    AND q.payload->'actorContext'->'tenant'->>'organizationId' = r.organization_id::text
  ORDER BY q.enqueued_at LIMIT 1
);

CREATE FUNCTION preserve_workflow_admission_context() RETURNS trigger AS $$
DECLARE
  prior_context jsonb;
BEGIN
  IF NEW.topic <> 'workflow.run.execute' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN prior_context := OLD.payload->'actorContext'; END IF;
  UPDATE workflow_runs r SET admission_actor_context = CASE
    WHEN prior_context->'actor'->>'actorId' = COALESCE(r.retried_by_actor_id, r.started_by_actor_id)
      AND prior_context->'actor'->>'actorType' = COALESCE(r.retried_by_actor_type, r.started_by_actor_type)
      AND prior_context->'tenant'->>'organizationId' = r.organization_id::text
      THEN prior_context
    ELSE NEW.payload->'actorContext' END
  WHERE r.id::text = NEW.payload->>'workflowRunId' AND r.admission_actor_context IS NULL
    AND ((prior_context->'actor'->>'actorId' = COALESCE(r.retried_by_actor_id, r.started_by_actor_id)
      AND prior_context->'actor'->>'actorType' = COALESCE(r.retried_by_actor_type, r.started_by_actor_type)
      AND prior_context->'tenant'->>'organizationId' = r.organization_id::text)
    OR (NEW.payload->'actorContext'->'actor'->>'actorId' = COALESCE(r.retried_by_actor_id, r.started_by_actor_id)
      AND NEW.payload->'actorContext'->'actor'->>'actorType' = COALESCE(r.retried_by_actor_type, r.started_by_actor_type)
      AND NEW.payload->'actorContext'->'tenant'->>'organizationId' = r.organization_id::text));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER queue_job_workflow_admission_context
BEFORE INSERT OR UPDATE OF payload ON queue_jobs
FOR EACH ROW EXECUTE FUNCTION preserve_workflow_admission_context();
