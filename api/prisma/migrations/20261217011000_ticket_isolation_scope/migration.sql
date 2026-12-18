BEGIN;
-- One private OS account and Computer per isolated client. Fail on conflicting legacy reservations.
CREATE UNIQUE INDEX dev_ticket_isolations_machine_id_key ON dev_ticket_isolations(machine_id);

-- Survive unlinking. A legacy import has no trustworthy original forge ID.
-- The exclusive DDL lock lasts until commit. No application transaction can observe
-- the two disabled guards, even if the backfill aborts and PostgreSQL rolls back.
ALTER TABLE tasks ADD COLUMN imported_source_id UUID, ADD COLUMN imported_repository_id TEXT;
ALTER TABLE tasks DISABLE TRIGGER tasks_protect_archived_board;
ALTER TABLE tasks DISABLE TRIGGER z_project_archive_read_only;
UPDATE tasks t SET imported_source_id = l.source_id FROM task_external_links l WHERE l.task_id = t.id;
ALTER TABLE tasks ENABLE TRIGGER tasks_protect_archived_board;
ALTER TABLE tasks ENABLE TRIGGER z_project_archive_read_only;

-- Receipts outlive the short-lived relay spool, including unknown engine outcomes.
ALTER TABLE executor_t3_command_receipts ADD COLUMN launch_scope JSONB, ADD COLUMN launch_offered_at TIMESTAMPTZ,
  ADD COLUMN launch_thread_id TEXT;
COMMIT;
