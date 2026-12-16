ALTER TABLE comms_conversation_tickets
  ALTER COLUMN task_id DROP NOT NULL,
  ADD COLUMN report_message_id uuid,
  ADD COLUMN triage text,
  ADD COLUMN trigger_id uuid,
  ADD COLUMN note_id uuid,
  ADD CONSTRAINT support_report_shape CHECK (
    (report_message_id IS NULL AND task_id IS NOT NULL AND triage IS NULL AND trigger_id IS NULL AND note_id IS NULL)
    OR (report_message_id IS NOT NULL AND trigger_id IS NOT NULL AND triage IS NOT NULL
      AND ((task_id IS NULL AND triage = 'dismissed' AND note_id IS NOT NULL)
        OR (task_id IS NOT NULL AND triage IN ('pending','needs_info','assessed','dismissed') AND note_id IS NULL)))
  );
DROP INDEX comms_conversation_tickets_task_id_key;
CREATE UNIQUE INDEX comms_conversation_tickets_manual_key ON comms_conversation_tickets(task_id)
  WHERE report_message_id IS NULL;
CREATE INDEX comms_conversation_tickets_task_id_idx ON comms_conversation_tickets(task_id);
CREATE UNIQUE INDEX comms_conversation_tickets_report_message_id_key ON comms_conversation_tickets(report_message_id);
