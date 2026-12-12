-- Per-user recent message lookups (activity, search, and unread DM scans).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "messages_user_created_at_idx"
  ON "messages"("user_id", "created_at" DESC);
