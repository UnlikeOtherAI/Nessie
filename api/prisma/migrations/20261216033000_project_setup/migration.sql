-- Historical assignments and moves confer no combined-rule authority.
ALTER TABLE tasks ADD COLUMN assignment_event_id uuid, ADD COLUMN column_event_id uuid;

-- The same row lock that serializes pickup also serializes brief and Eval
-- revisions, even for edits that restore the exact original text.
ALTER TABLE tasks ADD COLUMN start_generation integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN brief_revision integer NOT NULL DEFAULT 0;
ALTER TABLE agent_ticket_work ADD COLUMN pending_start_approval jsonb, ADD COLUMN start_generation integer;
CREATE FUNCTION advance_ticket_brief() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.brief_revision := OLD.brief_revision + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER ticket_brief_changed BEFORE UPDATE OF title, purpose, detail ON tasks
FOR EACH ROW WHEN ((OLD.title, OLD.purpose, OLD.detail) IS DISTINCT FROM (NEW.title, NEW.purpose, NEW.detail))
EXECUTE FUNCTION advance_ticket_brief();

CREATE FUNCTION advance_ticket_eval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE tasks SET brief_revision = brief_revision + 1 WHERE id = OLD.task_id;
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.task_id IS DISTINCT FROM NEW.task_id) THEN
    UPDATE tasks SET brief_revision = brief_revision + 1 WHERE id = NEW.task_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER ticket_eval_changed AFTER INSERT OR UPDATE OR DELETE ON task_evals
FOR EACH ROW EXECUTE FUNCTION advance_ticket_eval();

CREATE TABLE project_setup_references (
  id uuid PRIMARY KEY,
  version integer NOT NULL DEFAULT 1,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE ON UPDATE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE ON UPDATE CASCADE,
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE ON UPDATE CASCADE,
  board_id uuid REFERENCES boards(id) ON DELETE CASCADE ON UPDATE CASCADE,
  repository_id uuid,
  computer_id uuid,
  environment_id uuid,
  t3_project_id text,
  column_ids uuid[] NOT NULL,
  expires_at timestamptz(6) NOT NULL
);
CREATE INDEX project_setup_references_expires_at_idx ON project_setup_references(expires_at);
