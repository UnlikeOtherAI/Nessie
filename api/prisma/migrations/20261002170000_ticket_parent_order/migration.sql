ALTER TABLE "tasks" ADD COLUMN "parent_position" INTEGER;
WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY parent_task_id ORDER BY created_at, id) - 1 AS position
  FROM tasks WHERE parent_task_id IS NOT NULL
  -- Frozen board snapshots are never mutated. Their null ranks still sort
  -- deterministically by id until the board becomes editable again.
  AND NOT EXISTS (
    SELECT 1 FROM boards WHERE boards.id = tasks.board_id AND boards.archived_at IS NOT NULL
  )
)
UPDATE tasks SET parent_position = ordered.position FROM ordered WHERE tasks.id = ordered.id;
CREATE INDEX "tasks_parent_task_id_parent_position_id_idx" ON "tasks"("parent_task_id", "parent_position", "id");
DROP INDEX IF EXISTS "tasks_parent_task_id_idx";
