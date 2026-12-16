-- Preserve the replay claim on the inbound report. Manual links retain their
-- existing cascading foreign key and the conversation owns claim retention.
ALTER TABLE comms_conversation_tickets DROP CONSTRAINT support_report_shape,
  ADD CONSTRAINT support_report_shape CHECK (
    (report_message_id IS NULL AND task_id IS NOT NULL AND triage IS NULL AND trigger_id IS NULL AND note_id IS NULL)
    OR (report_message_id IS NOT NULL AND trigger_id IS NOT NULL AND triage IS NOT NULL
      AND ((task_id IS NULL AND triage = 'dismissed' AND note_id IS NOT NULL)
        OR (task_id IS NULL AND triage = 'removed' AND note_id IS NULL)
        OR (task_id IS NOT NULL AND triage IN ('pending','needs_info','assessed','dismissed') AND note_id IS NULL)))
  );

CREATE FUNCTION retain_support_report_claims() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE comms_conversation_tickets SET task_id = NULL, triage = 'removed'
    WHERE task_id = OLD.id AND report_message_id IS NOT NULL;
  RETURN OLD;
END;
$$;

CREATE TRIGGER retain_support_report_claims BEFORE DELETE ON tasks
  FOR EACH ROW EXECUTE FUNCTION retain_support_report_claims();
