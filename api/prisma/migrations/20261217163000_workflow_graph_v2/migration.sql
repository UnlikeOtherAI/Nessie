BEGIN;
CREATE TABLE workflow_definitions (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name text NOT NULL, version integer NOT NULL DEFAULT 1, graph jsonb NOT NULL
);
CREATE INDEX workflow_definitions_organization_id_team_id_idx ON workflow_definitions(organization_id, team_id);
CREATE TABLE workflow_revisions (
  id uuid PRIMARY KEY, definition_id uuid NOT NULL REFERENCES workflow_definitions(id) ON DELETE RESTRICT,
  version integer NOT NULL, graph jsonb NOT NULL, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(definition_id, version)
);
CREATE FUNCTION protect_workflow_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Publish a new workflow revision';
END
$$;
CREATE TRIGGER workflow_revision_immutable BEFORE UPDATE OR DELETE ON workflow_revisions
  FOR EACH ROW EXECUTE FUNCTION protect_workflow_revision();
CREATE TABLE workflow_installations_v2 (
  id uuid PRIMARY KEY, revision_id uuid NOT NULL REFERENCES workflow_revisions(id) ON DELETE RESTRICT,
  responsible_actor_id uuid, grant_id uuid, revoked_at timestamp(3),
  CHECK ((responsible_actor_id IS NULL) = (grant_id IS NULL))
);
CREATE TABLE workflow_bindings (
  id uuid PRIMARY KEY, installation_id uuid NOT NULL REFERENCES workflow_installations_v2(id) ON DELETE CASCADE,
  selector jsonb NOT NULL
);
CREATE TABLE workflow_signal_receipts (dedup_key text PRIMARY KEY, issue_key text);
CREATE INDEX workflow_signal_receipts_issue_key_idx ON workflow_signal_receipts(issue_key);
CREATE TABLE workflow_runs_v2 (
  trigger_data jsonb NOT NULL DEFAULT '{}',
  id uuid PRIMARY KEY, installation_id uuid NOT NULL REFERENCES workflow_installations_v2(id) ON DELETE RESTRICT,
  revision_id uuid NOT NULL REFERENCES workflow_revisions(id) ON DELETE RESTRICT, delegated_actor_id uuid NOT NULL,
  grant_id uuid, task_id uuid, event text NOT NULL, status text NOT NULL DEFAULT 'pending',
  cursor jsonb NOT NULL, version integer NOT NULL DEFAULT 1,
  CHECK (event = 'manual' OR grant_id IS NOT NULL)
);
CREATE TABLE workflow_work_units (
  id uuid PRIMARY KEY, workflow_run_id uuid NOT NULL REFERENCES workflow_runs_v2(id) ON DELETE RESTRICT,
  repository text NOT NULL CHECK (repository = lower(btrim(repository)) AND repository <> ''),
  branch text NOT NULL CHECK (branch = btrim(branch) AND branch <> ''),
  workspace text NOT NULL, generation integer NOT NULL DEFAULT 1,
  sessions jsonb NOT NULL DEFAULT '[]', pull_request jsonb, evidence jsonb NOT NULL DEFAULT '[]',
  UNIQUE(workflow_run_id, repository, branch)
);
CREATE TABLE workflow_ticket_plans (
  task_id uuid PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, team_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1, plan jsonb NOT NULL
);
CREATE TABLE workflow_command_receipts (
  team_id uuid NOT NULL, actor_id uuid NOT NULL, key text NOT NULL, digest text NOT NULL, result jsonb NOT NULL,
  PRIMARY KEY(team_id, actor_id, key)
);

-- Old and unresolved reservations stay live. A unitless writer is exclusive across
-- the entire ticket, including concurrent old/new launchers during deployment.
LOCK TABLE dev_ticket_writers IN ACCESS EXCLUSIVE MODE;
ALTER TABLE dev_ticket_writers
  ADD COLUMN work_unit_id uuid REFERENCES workflow_work_units(id) ON DELETE RESTRICT,
  ADD COLUMN canonical_repository text,
  ADD CONSTRAINT dev_ticket_writer_unit_target CHECK (work_unit_id IS NULL OR
    (canonical_repository IS NOT NULL AND branch IS NOT NULL));
UPDATE dev_ticket_writers SET canonical_repository =
  lower(intent #>> '{repository,host}') || '/' || (intent #>> '{repository,repositoryId}')
WHERE source = 't3' AND branch IS NOT NULL;
DROP INDEX dev_ticket_one_writer;
CREATE UNIQUE INDEX dev_ticket_legacy_writer ON dev_ticket_writers(task_id)
  WHERE released_at IS NULL AND work_unit_id IS NULL;
CREATE UNIQUE INDEX dev_ticket_unit_writer ON dev_ticket_writers(work_unit_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX dev_ticket_branch_writer ON dev_ticket_writers(canonical_repository, branch)
  WHERE released_at IS NULL;
CREATE FUNCTION guard_ticket_work_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.task_id::text, 452));
  IF NEW.work_unit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workflow_work_units u JOIN workflow_runs_v2 r ON r.id = u.workflow_run_id
    JOIN workflow_revisions v ON v.id = r.revision_id JOIN workflow_definitions d ON d.id = v.definition_id
    WHERE u.id = NEW.work_unit_id AND r.task_id = NEW.task_id AND d.team_id = NEW.team_id
      AND d.organization_id = NEW.organization_id AND u.branch = NEW.branch
      AND u.repository = NEW.canonical_repository AND r.status IN ('running','pending')
  ) THEN RAISE EXCEPTION 'Invalid writer target'; END IF;
  IF EXISTS (SELECT 1 FROM dev_ticket_writers w WHERE w.task_id = NEW.task_id
    AND w.released_at IS NULL AND w.id <> NEW.id AND (w.work_unit_id IS NULL OR NEW.work_unit_id IS NULL))
  THEN RETURN NULL; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_ticket_unit BEFORE INSERT OR UPDATE OF work_unit_id, released_at, task_id, branch, canonical_repository
  ON dev_ticket_writers FOR EACH ROW EXECUTE FUNCTION guard_ticket_work_unit();
COMMIT;
