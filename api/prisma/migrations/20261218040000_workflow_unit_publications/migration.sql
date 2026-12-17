ALTER TABLE workflow_work_units
  ADD COLUMN pull_request_url text,
  ADD COLUMN last_pr_state text,
  ADD COLUMN pr_seen_at timestamp(3),
  ADD COLUMN last_checks jsonb,
  ADD COLUMN delivery_receipt jsonb;

-- Bind an earlier publication only when the host number and head belong to
-- this writer. Never seed a sibling with another branch's delivery receipt.
UPDATE workflow_work_units u SET pull_request_url = a.pull_request_url,
  last_pr_state = a.last_pr_state, pr_seen_at = a.pr_seen_at,
  last_checks = a.last_checks, delivery_receipt = a.delivery_receipt
FROM dev_ticket_writers w JOIN agent_ticket_work a ON a.id = w.work_id
WHERE w.work_unit_id = u.id AND w.released_at IS NULL
  AND w.pr_number::text = u.pull_request->>'number' AND w.pr_head = u.pull_request->>'headSha'
  AND a.pull_request_url = 'https://' || (w.intent #>> '{repository,host}') || '/' ||
      (w.intent #>> '{repository,repository}') ||
      (CASE WHEN w.intent #>> '{repository,provider}' = 'github' THEN '/pull/' ELSE '/pulls/' END) || w.pr_number;
CREATE OR REPLACE FUNCTION guard_ticket_work_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.task_id::text, 452));
  IF NEW.work_unit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workflow_work_units u JOIN workflow_runs_v2 r ON r.id = u.workflow_run_id
    JOIN workflow_revisions v ON v.id = r.revision_id JOIN workflow_definitions d ON d.id = v.definition_id
    WHERE u.id = NEW.work_unit_id AND r.task_id = NEW.task_id AND d.team_id = NEW.team_id
      AND d.organization_id = NEW.organization_id AND u.branch = NEW.branch
      AND u.repository = NEW.canonical_repository AND (r.status IN ('running','pending') OR (
        r.status = 'waiting' AND EXISTS (
          WITH RECURSIVE frames(graph, state, depth) AS (
            SELECT coalesce(r.cursor #> '{plan,graph}', v.graph), r.cursor, 0
            UNION ALL
            SELECT child.value->'graph', child.value->'cursor', f.depth + 1
            FROM frames f CROSS JOIN LATERAL jsonb_each(f.state->'children') child
            CROSS JOIN LATERAL jsonb_array_elements(f.graph->'nodes') parent
            WHERE f.depth < 4 AND parent->>'type' = 'subworkflow' AND parent->>'id' = child.key
              AND parent->>'revisionId' = child.value->>'revisionId'
              AND f.state->'results'->child.key->>'state' IN ('running','waiting')
          )
          SELECT 1 FROM frames f CROSS JOIN LATERAL jsonb_array_elements(f.graph->'nodes') n
          WHERE n->>'type' = 't3_session' AND n->>'access' = 'writer'
            AND f.state->'results'->(n->>'id')->>'state' = 'waiting'
            AND f.state->'results'->(n->>'id')->>'outcome' = 't3_session'
        )
      ))
      AND EXISTS (SELECT 1 FROM workflow_installations_v2 i WHERE i.id = r.installation_id AND i.revoked_at IS NULL
        AND (r.event = 'manual' OR (r.grant_id = i.grant_id AND r.delegated_actor_id = i.responsible_actor_id)))
  ) THEN RAISE EXCEPTION 'Invalid writer target'; END IF;
  IF EXISTS (SELECT 1 FROM dev_ticket_writers w WHERE w.task_id = NEW.task_id
    AND w.released_at IS NULL AND w.id <> NEW.id AND (w.work_unit_id IS NULL OR NEW.work_unit_id IS NULL))
  THEN RETURN NULL; END IF;
  RETURN NEW;
END
$$;

CREATE TABLE workflow_effect_receipts (
  operation_id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES workflow_runs_v2(id) ON DELETE CASCADE,
  outcome jsonb NOT NULL
);

-- Heartbeat changes on cursor saves. A worker lost after reserve must not
-- leave a running row permanently invisible to the recovery controls.
ALTER TABLE workflow_runs_v2 ADD COLUMN heartbeat_at timestamptz NOT NULL DEFAULT now();
CREATE FUNCTION touch_workflow_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.heartbeat_at = now();
  RETURN NEW;
END
$$;
CREATE TRIGGER touch_workflow_run BEFORE UPDATE OF cursor, status ON workflow_runs_v2
  FOR EACH ROW EXECUTE FUNCTION touch_workflow_run();
CREATE INDEX workflow_running_heartbeat ON workflow_runs_v2(heartbeat_at) WHERE status = 'running';

ALTER TABLE workflow_installations_v2 ADD COLUMN health_issue text;
