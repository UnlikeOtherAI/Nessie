ALTER TABLE workflow_runs ADD COLUMN execution_actor_context jsonb;
ALTER TABLE approval_requests ADD COLUMN effect_actor_context jsonb,
  ADD COLUMN effect_completed_at timestamp(3), ADD COLUMN effect_claimed_at timestamp(3),
  ADD COLUMN effect_retry_at timestamp(3);

-- Recover server-captured authority only when it matches the durable starter.
UPDATE workflow_runs r SET execution_actor_context = (
  SELECT q.payload->'actorContext' FROM queue_jobs q
  WHERE q.topic = 'workflow.run.execute' AND q.payload->>'workflowRunId' = r.id::text
    AND q.payload->'actorContext'->'actor'->>'actorId' = r.started_by_actor_id
    AND q.payload->'actorContext'->'actor'->>'actorType' = r.started_by_actor_type
    AND q.payload->'actorContext'->'tenant'->>'organizationId' = r.organization_id::text
  ORDER BY q.enqueued_at LIMIT 1
);
-- Installation-owned unattended work has a structural service identity, not a human grant.
UPDATE workflow_runs r SET execution_actor_context = jsonb_build_object(
  'actor', jsonb_build_object('actorId', r.started_by_actor_id, 'actorType', 'service', 'roles', jsonb_build_array('system')),
  'tenant', jsonb_strip_nulls(jsonb_build_object('organizationId', r.organization_id, 'teamId', i.team_id,
    'projectId', i.project_id, 'channelId', i.channel_id)),
  'actionContext', jsonb_strip_nulls(jsonb_build_object('requestId', 'workflow-recovery:' || r.id::text,
    'channelId', i.channel_id, 'purpose', 'workflow.recovery')))
FROM workflow_installations i WHERE i.id = r.installation_id
  AND r.execution_actor_context IS NULL AND r.started_by_actor_type = 'service' AND r.started_by_actor_id = i.id::text;
WITH RECURSIVE inherited AS (
  SELECT id, execution_actor_context FROM workflow_runs WHERE execution_actor_context IS NOT NULL
  UNION
  SELECT child.id, parent.execution_actor_context FROM workflow_runs child
    JOIN inherited parent ON child.retried_from_workflow_run_id = parent.id
    WHERE child.execution_actor_context IS NULL
)
UPDATE workflow_runs r SET execution_actor_context = inherited.execution_actor_context FROM inherited WHERE inherited.id = r.id;
-- Repair malformed release jobs and mismatched operator continuations, without deleting live work.
UPDATE queue_jobs q SET payload = jsonb_set(q.payload, '{actorContext}', r.execution_actor_context),
  status = CASE WHEN q.status IN ('failed', 'dead') THEN 'pending' ELSE q.status END,
  attempt = CASE WHEN q.status IN ('failed', 'dead') THEN 0 ELSE q.attempt END
FROM workflow_runs r WHERE q.topic = 'workflow.run.execute' AND q.payload->>'workflowRunId' = r.id::text
  AND r.status IN ('pending', 'running') AND r.execution_actor_context IS NOT NULL
  AND (q.payload->'actorContext' IS NULL OR q.payload->'actorContext'->'actor'->>'actorId' IS DISTINCT FROM r.started_by_actor_id);

-- Legacy ordinary parked approvals need no presser SSO proof. Keep DeepCRM
-- decisions intact: their absent historical UOA proof cannot be manufactured.
UPDATE approval_requests a SET effect_actor_context = jsonb_build_object(
  'actor', jsonb_build_object('actorId', a.resolver_id, 'actorType', 'user'),
  'tenant', jsonb_strip_nulls(jsonb_build_object('organizationId', a.organization_id, 'teamId', a.team_id,
    'projectId', a.project_id)),
  'actionContext', jsonb_build_object('requestId', 'approval-recovery:' || a.id::text)), effect_retry_at = now()
WHERE a.status IN ('approved', 'rejected') AND a.resolver_id IS NOT NULL
  AND ((a.action = 'tool.invoke' AND EXISTS (SELECT 1 FROM runs r WHERE r.id = a.run_id AND r.status = 'waiting_approval'))
    OR (a.status = 'approved' AND a.action IN ('knowledge.page.publish', 'agent.todo_template.publish')
      AND (a.resolution_note IS NULL OR a.resolution_note NOT LIKE '%effect:%')));

-- Repairs must wake listeners in the same commit that makes the job claimable.
SELECT pg_notify('nessie_queue', 'workflow.run.execute') WHERE EXISTS (
  SELECT 1 FROM queue_jobs WHERE topic = 'workflow.run.execute' AND status = 'pending'
);
