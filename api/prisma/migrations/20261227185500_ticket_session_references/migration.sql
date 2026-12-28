-- The writer's owner remains the single authority. A reference carries no T3 grant.
CREATE TABLE dev_ticket_session_references (
  work_id uuid NOT NULL REFERENCES agent_ticket_work(id) ON DELETE CASCADE,
  writer_id uuid NOT NULL REFERENCES dev_ticket_writers(id) ON DELETE CASCADE,
  assignment_revision integer NOT NULL,
  generation integer NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (work_id, writer_id)
);
CREATE INDEX dev_ticket_session_references_writer_id_idx ON dev_ticket_session_references(writer_id);

-- Older and deliberately scheduled reminders must still fire as requested.
ALTER TABLE agent_reminders ADD COLUMN automatic_check boolean NOT NULL DEFAULT false;

-- A claim is a lease. Keep the signal until a successful check commits.
ALTER TABLE dev_thread_links ADD COLUMN request_hint_at timestamp(3);
-- The quiet cursor alone also records empty polls. Only visible activity on
-- the actual writer turn counts as evidence for skipping an automatic wake.
ALTER TABLE workflow_progress_cursors ADD COLUMN activity_at timestamp(3);
