-- Admission is a structural reservation, independent of human-written summaries.
ALTER TABLE workflow_runs ADD COLUMN execution_admitted_at timestamp(3);

UPDATE workflow_runs r SET execution_admitted_at = COALESCE(r.started_at, (
  SELECT MIN(q.enqueued_at) FROM queue_jobs q
  WHERE q.topic = 'workflow.run.execute' AND q.payload->>'workflowRunId' = r.id::text
));

-- Preserve reservations while older application instances still enqueue jobs.
CREATE FUNCTION reserve_workflow_execution_admission() RETURNS trigger AS $$
BEGIN
  IF NEW.topic = 'workflow.run.execute' THEN
    UPDATE workflow_runs SET execution_admitted_at = NEW.enqueued_at
    WHERE id::text = NEW.payload->>'workflowRunId' AND execution_admitted_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER queue_job_workflow_execution_admission
AFTER INSERT ON queue_jobs FOR EACH ROW EXECUTE FUNCTION reserve_workflow_execution_admission();
