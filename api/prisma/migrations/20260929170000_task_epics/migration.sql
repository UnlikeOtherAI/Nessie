-- Epics: a ticket whose type has the `epic` role holds other tickets on its
-- own board, one level deep (docs/plans/2026-09-29-epics-and-ticket-types/
-- data-model.md §3.4, the `task_epics` half: the `parent_task_id` half of
-- step 3, then steps 4 and 5). Additive only: `parent_task_id` has existed
-- since 2026-04-08 and nothing has written it since 2026-04-14, so the previous
-- build keeps running beside this schema.

-- 3. Children reads, and the SET NULL cascade's scan, find a parent's tickets
--    by this column. `tasks` is not on the lint-migrations CONCURRENTLY list,
--    so a plain index matches every other `tasks` index.
CREATE INDEX "tasks_parent_task_id_idx" ON "tasks"("parent_task_id");

-- 4. Clear the April links. The phase-1 spawn runtime (524470d75) wrote
--    `parent_task_id` for agent-spawned sub-tasks, and a36ad0912 removed that
--    writer. No epic exists yet, so any remaining link would break "a parent
--    is an epic". A row on an archived board is left alone rather than the
--    archived-board trigger disabled: every read projects a parent only when
--    it names a readable epic of the child's own board, so such a link is
--    never shown, and a board removal's move clears it before those tickets
--    could be edited again. A projectless row passes, because the trigger
--    checks nothing without a project.
UPDATE "tasks"
   SET "parent_task_id" = NULL
 WHERE "parent_task_id" IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM "boards" b
      WHERE b."id" = "tasks"."board_id" AND b."archived_at" IS NOT NULL
   );

-- 5. A ticket is never its own parent — the one hierarchy rule the storage
--    layer can hold. The rest (a parent is an epic of the same board, an epic
--    has no parent, …) are kept by the one writer, `task-hierarchy.ts`.
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_not_self"
    CHECK ("parent_task_id" IS NULL OR "parent_task_id" <> "id");
