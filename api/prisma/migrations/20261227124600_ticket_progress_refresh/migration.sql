-- All ticket writers, including board sync and agent work, journal a change.
-- Queue only when there is a card. Neither a read nor a retry moves it again.
CREATE FUNCTION enqueue_ticket_progress_refresh() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM messages
    WHERE role = 'assistant' AND root_message_id IS NULL AND deleted_at IS NULL
      AND metadata ? 'ticketWorkStarted'
      AND metadata #>> '{ticketWorkStarted,taskId}' = NEW.task_id::text
  ) THEN
    INSERT INTO queue_jobs (topic, payload, idempotency_key)
    VALUES ('ticket-progress.refresh', jsonb_build_object('eventId', NEW.id), 'ticket-progress:' || NEW.id)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

-- The ticket timeline's public change kinds, excluding run internals.
CREATE TRIGGER ticket_progress_refresh AFTER INSERT ON task_events
FOR EACH ROW WHEN (NEW.event_type IN (
  'assigned', 'unassigned', 'attachment_added', 'attachment_removed', 'checklist_updated',
  'evals_updated', 'dependencies_changed', 'column_entered', 'comment_added', 'comment_deleted',
  'comment_edited', 'detail_edited', 'labels_changed', 'parent_changed', 'priority_changed',
  'schedule_changed', 'status_changed', 'type_changed', 'work_started', 'work_queued',
  'work_paused', 'work_resumed', 'work_ended', 'repository_feedback', 'repository_feedback_sent',
  'repository_feedback_unverified'
)) EXECUTE FUNCTION enqueue_ticket_progress_refresh();
