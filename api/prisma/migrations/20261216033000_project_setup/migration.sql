-- Historical assignments and moves confer no combined-rule authority.
ALTER TABLE tasks ADD COLUMN assignment_event_id uuid, ADD COLUMN column_event_id uuid;

CREATE TABLE project_setup_references (
  id uuid PRIMARY KEY,
  version integer NOT NULL DEFAULT 1,
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  requester_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  board_id uuid,
  column_ids uuid[] NOT NULL,
  expires_at timestamptz(6) NOT NULL
);
CREATE INDEX project_setup_references_expires_at_idx ON project_setup_references(expires_at);
