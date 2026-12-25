CREATE INDEX CONCURRENTLY IF NOT EXISTS "messages_thread_id_updated_at_idx"
  ON "messages"("thread_id", "updated_at");
