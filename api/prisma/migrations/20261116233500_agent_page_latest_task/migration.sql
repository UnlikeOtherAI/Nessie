-- Status asks for the latest accessible task of each child. Keep its LIMIT
-- probe independent of the size of that child's historical task list.
CREATE INDEX "tasks_agent_id_created_at_idx" ON "tasks" ("agent_id", "created_at" DESC);
