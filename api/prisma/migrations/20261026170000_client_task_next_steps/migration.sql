ALTER TYPE "UserAlertKind" ADD VALUE 'task_due';
ALTER TABLE tasks ADD COLUMN client_reference jsonb,
  ADD COLUMN remind_at timestamp(3),
  ADD COLUMN reminder_generation integer NOT NULL DEFAULT 0;
CREATE INDEX tasks_client_reference_idx ON tasks USING gin (client_reference);
