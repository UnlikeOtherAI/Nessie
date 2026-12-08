-- Resume the waiting parent from an existing provider receipt. This topic is
-- consumed only by workers that can project a receipt without provisioning.
INSERT INTO queue_jobs (topic, payload, idempotency_key)
SELECT 'workflow.environment.settle', jsonb_build_object('instanceId', i.id),
       'workflow-environment-settle:' || i.id
FROM execution_environment_instances i
JOIN workflow_step_runs s ON s.id = i.workflow_step_run_id AND s.workflow_run_id = i.workflow_run_id
JOIN workflow_runs r ON r.id = s.workflow_run_id
WHERE s.status = 'running' AND r.status = 'running' AND i.status IN ('ready', 'failed', 'terminated')
ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

-- An asynchronous step may already be complete while the next ordered step
-- is pending and its continuation was never inserted. Use the original
-- starter's saved authority and the same continuation key as live delivery.
WITH interrupted AS (
  SELECT r.id AS run_id, previous.id AS step_id,
         COALESCE(r.execution_actor_context, original.payload->'actorContext') AS actor
  FROM workflow_runs r
  CROSS JOIN LATERAL (
    SELECT s.sequence, s.status FROM workflow_step_runs s
    WHERE s.workflow_run_id = r.id AND s.status IN ('pending', 'running', 'blocked')
    ORDER BY s.sequence LIMIT 1
  ) next
  JOIN workflow_step_runs previous ON previous.workflow_run_id = r.id AND previous.sequence = next.sequence - 1
  LEFT JOIN LATERAL (
    SELECT q.payload FROM queue_jobs q
    WHERE r.execution_actor_context IS NULL AND q.topic = 'workflow.run.execute'
      AND q.payload->>'workflowRunId' = r.id::text
      AND q.payload->'actorContext'->'actor'->>'actorId' = r.started_by_actor_id
      AND q.payload->'actorContext'->'actor'->>'actorType' = r.started_by_actor_type
      AND q.payload->'actorContext'->'tenant'->>'organizationId' = r.organization_id::text
    ORDER BY q.enqueued_at LIMIT 1
  ) original ON true
  WHERE r.status = 'running' AND next.status = 'pending' AND previous.status = 'completed'
    AND previous.step_type IN ('environment_launch', 'agent_task', 'agent')
)
INSERT INTO queue_jobs (topic, payload, idempotency_key)
SELECT 'workflow.run.execute', jsonb_build_object('actorContext', actor, 'workflowRunId', run_id),
       'workflow-run:continue:' || run_id || ':' || step_id
FROM interrupted WHERE actor IS NOT NULL
ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

-- Migrations precede the worker rollout. Deliver an unclaimed dead allocation
-- on the recovery topic so an older, incapable replica cannot exhaust it again.
INSERT INTO queue_jobs (topic, payload, idempotency_key)
SELECT 'execution.environment.recover-allocation', q.payload, 'execution-environment:recover-allocation:' || i.id
FROM execution_environment_instances i JOIN queue_jobs q ON q.idempotency_key = 'execution-environment:' || i.id
WHERE q.topic = 'execution.environment.allocate' AND q.status = 'dead'
  AND q.error_message = 'EXECUTION_RUNNER_NOT_LOCAL' AND i.status = 'pending'
  AND NOT EXISTS (SELECT 1 FROM execution_leases l WHERE l.instance_id = i.id)
ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

SELECT pg_notify('nessie_queue', topic) FROM (VALUES
  ('workflow.environment.settle'), ('workflow.run.execute'), ('execution.environment.recover-allocation')
) AS topics(topic);
