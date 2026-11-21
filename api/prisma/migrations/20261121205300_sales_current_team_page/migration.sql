-- A common stage spans thousands of relationships. Page in team queue order
-- so PostgreSQL can stop as soon as it finds the next 51 permitted items.
CREATE INDEX CONCURRENTLY outbox_team_waiting_queue ON outbox_items
  (team_id, queue_entered_at DESC, id DESC)
  INCLUDE (sales_relationship_id, endpoint_id, status)
  WHERE answered_by_message_id IS NULL;
