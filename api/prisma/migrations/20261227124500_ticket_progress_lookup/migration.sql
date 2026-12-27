-- Ticket activity and card writers look up only live top-level progress cards.
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_ticket_progress_idx
ON messages ((metadata #>> '{ticketWorkStarted,taskId}'))
WHERE role = 'assistant' AND root_message_id IS NULL AND deleted_at IS NULL
  AND metadata ? 'ticketWorkStarted';
