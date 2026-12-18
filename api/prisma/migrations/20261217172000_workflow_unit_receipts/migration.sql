-- Pull publication and ambiguous-launch recovery use different receipt paths.
-- Keep both atomic with the unit projection, including any evidence invalidation.
CREATE FUNCTION sync_workflow_unit_writer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.work_unit_id IS NULL OR NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
  UPDATE workflow_work_units u SET
    generation = NEW.generation,
    sessions = CASE WHEN NEW.session_id IS NULL OR u.sessions @> jsonb_build_array(NEW.session_id)
      THEN u.sessions ELSE u.sessions || jsonb_build_array(NEW.session_id) END,
    pull_request = CASE WHEN NEW.pr_number IS NULL THEN NULL ELSE
      jsonb_build_object('number', NEW.pr_number, 'headSha', NEW.pr_head) END,
    evidence = CASE WHEN u.generation <> NEW.generation
      OR u.pull_request ->> 'headSha' IS DISTINCT FROM NEW.pr_head
      OR u.pull_request ->> 'number' IS DISTINCT FROM NEW.pr_number::text
      THEN '[]'::jsonb ELSE u.evidence END
  WHERE u.id = NEW.work_unit_id;
  RETURN NEW;
END
$$;
CREATE TRIGGER sync_workflow_unit_writer_receipts
  AFTER INSERT OR UPDATE OF session_id, generation, pr_head, pr_number ON dev_ticket_writers
  FOR EACH ROW EXECUTE FUNCTION sync_workflow_unit_writer();

CREATE TABLE workflow_progress_cursors (
  writer_id uuid NOT NULL REFERENCES dev_ticket_writers(id) ON DELETE CASCADE,
  monitor_id text NOT NULL, turn text NOT NULL,
  after_position bigint NOT NULL CHECK (after_position >= 0),
  checked_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  concern text CHECK (concern IN ('shell_poll_loop','cascading_builds','rabbit_hole','stall')),
  PRIMARY KEY(writer_id, monitor_id, turn)
);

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
          SELECT 1 FROM jsonb_array_elements(coalesce(r.cursor #> '{plan,graph,nodes}', v.graph->'nodes')) n
          WHERE n->>'type' = 't3_session' AND n->>'access' = 'writer'
            AND r.cursor->'results'->(n->>'id')->>'outcome' = 't3_session'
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
