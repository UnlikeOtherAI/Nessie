-- One private OS account and Computer per isolated client. Fail on conflicting legacy reservations.
CREATE UNIQUE INDEX dev_ticket_isolations_machine_id_key ON dev_ticket_isolations(machine_id);

-- Survive unlinking. A legacy import has no trustworthy original forge ID.
ALTER TABLE tasks ADD COLUMN imported_source_id UUID, ADD COLUMN imported_repository_id TEXT;
UPDATE tasks t SET imported_source_id = l.source_id FROM task_external_links l WHERE l.task_id = t.id;

-- Receipts outlive the short-lived relay spool, including unknown engine outcomes.
ALTER TABLE executor_t3_command_receipts ADD COLUMN launch_scope JSONB, ADD COLUMN launch_offered_at TIMESTAMPTZ;
