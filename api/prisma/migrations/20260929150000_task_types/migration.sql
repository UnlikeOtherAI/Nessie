-- Board-owned ticket types (docs/plans/2026-09-29-epics-and-ticket-types/
-- data-model.md §3.4, the `task_types` half: steps 1, 2, the `type_id` half of
-- 3, 6 and 7). Additive only: the previous build never reads or writes
-- `type_id`, so it keeps running beside this schema.

-- 1. What a type does, and the stable identity of a seeded one.
CREATE TYPE "TaskTypeRole" AS ENUM ('standard', 'epic');
CREATE TYPE "TaskTypeSystemKey" AS ENUM ('bug', 'feature', 'epic');

-- 2. A board's own vocabulary, shaped like `task_labels`: unique on its board
--    by normalised name, pinned to the board's project by a composite FK, and
--    cascaded with its board (a backstop — removal re-homes types first).
CREATE TABLE "task_types" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "board_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "system_name_key" "TaskTypeSystemKey",
    "role" "TaskTypeRole" NOT NULL DEFAULT 'standard',
    "color" TEXT NOT NULL DEFAULT '#6b7280',
    "icon" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_types_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "task_types_board_id_normalized_name_key"
    ON "task_types"("board_id", "normalized_name");
CREATE INDEX "task_types_board_id_position_idx" ON "task_types"("board_id", "position");
CREATE INDEX "task_types_project_id_idx" ON "task_types"("project_id");

ALTER TABLE "task_types" ADD CONSTRAINT "task_types_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_types" ADD CONSTRAINT "task_types_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_types" ADD CONSTRAINT "task_types_board_id_project_id_fkey"
    FOREIGN KEY ("board_id", "project_id") REFERENCES "boards"("id", "project_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. A ticket's type. `tasks` is not on the lint-migrations CONCURRENTLY list,
--    so a plain index matches every other `tasks` index. `SET NULL` is a
--    backstop: deleting a type re-points its tickets to the chosen
--    replacement in the same transaction before the row goes.
ALTER TABLE "tasks" ADD COLUMN "type_id" UUID;
CREATE INDEX "tasks_type_id_idx" ON "tasks"("type_id");
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_type_id_fkey"
    FOREIGN KEY ("type_id") REFERENCES "task_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Every active board starts with Bug, Feature and Epic, so types are
--    reachable on day one. The colours are LABEL_PALETTE entries; a seed has
--    no author. `updated_at` is written here because Prisma's @updatedAt has
--    no database default. Archived boards are frozen snapshots whose tickets
--    are all untyped, so they get nothing — and the trigger below would
--    refuse the write anyway.
INSERT INTO "task_types" (
    "id", "organization_id", "project_id", "board_id", "name", "normalized_name",
    "system_name_key", "role", "color", "icon", "position", "created_by_user_id",
    "created_at", "updated_at"
)
SELECT gen_random_uuid(), b."organization_id", b."project_id", b."id", s."name", lower(s."name"),
       s."system_name_key"::"TaskTypeSystemKey", s."role"::"TaskTypeRole", s."color", s."icon",
       s."position", NULL, now(), now()
  FROM "boards" b
 CROSS JOIN (VALUES
       (0, 'Bug', 'bug', 'standard', '#ef4444', 'bug'),
       (1, 'Feature', 'feature', 'standard', '#22c55e', 'feature'),
       (2, 'Epic', 'epic', 'epic', '#8b5cf6', 'epic')
     ) AS s("position", "name", "system_name_key", "role", "color", "icon")
 WHERE b."archived_at" IS NULL;

-- 7. An archived board's vocabulary is frozen with the rest of its structure.
--    `protect_archived_board_structure` already reads `board_id`, which is why
--    board_columns, task_labels and board_watchers share it. `tasks.type_id`
--    needs nothing new: `tasks_protect_archived_board` already freezes every
--    column of an archived board's ticket.
CREATE TRIGGER task_types_protect_archive BEFORE INSERT OR UPDATE OR DELETE ON task_types
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_structure();
