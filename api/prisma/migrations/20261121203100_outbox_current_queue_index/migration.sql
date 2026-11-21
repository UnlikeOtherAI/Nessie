CREATE INDEX CONCURRENTLY outbox_current_relationship_queue ON outbox_items
  (team_id, sales_relationship_id, queue_entered_at DESC, id DESC)
  WHERE answered_by_message_id IS NULL AND status <> 'skipped';
