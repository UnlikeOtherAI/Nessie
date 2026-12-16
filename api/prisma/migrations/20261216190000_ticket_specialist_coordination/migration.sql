CREATE TABLE dev_ticket_coordination (
  id uuid PRIMARY KEY,
  writer_id uuid NOT NULL REFERENCES dev_ticket_writers(id) ON DELETE CASCADE,
  work_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  generation integer NOT NULL,
  coordinator_run_id uuid NOT NULL,
  key text NOT NULL,
  kind text NOT NULL,
  status text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  run_id text,
  delegation_id uuid,
  approval_id uuid,
  request_id text,
  verdict text,
  digest text,
  lease_until timestamp(3),
  sealed jsonb,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT dev_ticket_coordination_identity UNIQUE (team_id, work_id, generation, key)
);

CREATE INDEX dev_ticket_coordination_queue ON dev_ticket_coordination (writer_id, kind, position);
