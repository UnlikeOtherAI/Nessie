BEGIN;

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
  question_digest text,
  lineage jsonb,
  read_at timestamp(3),
  lease_until timestamp(3),
  sealed jsonb,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT dev_ticket_coordination_identity UNIQUE (team_id, work_id, generation, writer_id, key)
);

CREATE INDEX dev_ticket_coordination_queue ON dev_ticket_coordination (writer_id, kind, position);
CREATE INDEX dev_ticket_coordination_delegation ON dev_ticket_coordination (delegation_id);

-- The shared ticket wake already emits t3_request. Persist it through the ordinary work run.
ALTER TABLE agent_ticket_work
  DROP CONSTRAINT agent_ticket_work_last_wake_reason_known,
  ADD CONSTRAINT agent_ticket_work_last_wake_reason_known CHECK (last_wake_reason IN (
    'pickup', 'dequeued', 'queued', 'ticket_commented', 'ticket_description_changed',
    'ticket_priority_changed', 'ticket_labels_changed', 'ticket_assignee_changed', 'ticket_moved',
    'thread_message', 'document_changed', 'session_turn_ended', 'session_interrupted', 'session_failed',
    'session_closed', 'reminder', 'quiet', 'machine_back_online', 'research_resumed', 't3_request'
  )) NOT VALID;

COMMIT;

ALTER TABLE agent_ticket_work VALIDATE CONSTRAINT agent_ticket_work_last_wake_reason_known;
