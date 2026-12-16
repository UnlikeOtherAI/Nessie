ALTER TABLE agent_ticket_work
  DROP CONSTRAINT agent_ticket_work_last_wake_reason_known,
  ADD CONSTRAINT agent_ticket_work_last_wake_reason_known CHECK (
    last_wake_reason IS NULL OR last_wake_reason IN (
      'pickup', 'dequeued', 'queued', 'ticket_commented', 'ticket_description_changed',
      'ticket_priority_changed', 'ticket_labels_changed', 'ticket_assignee_changed', 'ticket_moved',
      'thread_message', 'document_changed', 'session_turn_ended', 'session_interrupted',
      'session_failed', 'session_closed', 'reminder', 'quiet', 'machine_back_online', 'research_resumed',
      't3_request', 'repository_feedback'
    )
  ) NOT VALID;

ALTER TABLE agent_ticket_work VALIDATE CONSTRAINT agent_ticket_work_last_wake_reason_known;
