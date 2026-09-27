CREATE TYPE "BoardSystemNameKey" AS ENUM ('main');
CREATE TYPE "BoardColumnSystemNameKey" AS ENUM ('todo', 'in_progress', 'review', 'done');

ALTER TABLE "boards" ADD COLUMN "system_name_key" "BoardSystemNameKey";
ALTER TABLE "board_columns" ADD COLUMN "system_name_key" "BoardColumnSystemNameKey";

-- Backfill only the exact seeded default shape. If any part of the board or
-- any column has changed, leave every marker NULL and preserve the stored copy.
WITH untouched_default AS (
  SELECT b."id"
  FROM "boards" b
  WHERE b."is_default" = true
    AND b."created_by_user_id" IS NULL
    AND b."name" = 'Main board'
    AND b."position" = 0
    AND b."icon_emoji" IS NULL
    AND b."filter" = '{}'::jsonb
    AND b."updated_at" = b."created_at"
    AND (
      SELECT count(*)
      FROM "board_columns" c
      WHERE c."board_id" = b."id"
    ) = 4
    AND (
      SELECT count(DISTINCT c."position")
      FROM "board_columns" c
      WHERE c."board_id" = b."id"
    ) = 4
    AND NOT EXISTS (
      SELECT 1
      FROM "board_columns" c
      WHERE c."board_id" = b."id"
        AND NOT (
          (c."position" = 0 AND c."name" = 'To do' AND c."category" = 'todo' AND c."state_bindings" = '[]'::jsonb AND c."updated_at" = c."created_at")
          OR (c."position" = 1 AND c."name" = 'In progress' AND c."category" = 'in_progress' AND c."state_bindings" = '[]'::jsonb AND c."updated_at" = c."created_at")
          OR (c."position" = 2 AND c."name" = 'Review' AND c."category" = 'review' AND c."state_bindings" = '[]'::jsonb AND c."updated_at" = c."created_at")
          OR (c."position" = 3 AND c."name" = 'Done' AND c."category" = 'done' AND c."state_bindings" = '[]'::jsonb AND c."updated_at" = c."created_at")
        )
    )
)
UPDATE "boards" b
SET "system_name_key" = 'main'
FROM untouched_default u
WHERE b."id" = u."id";

UPDATE "board_columns" c
SET "system_name_key" = CASE c."position"
  WHEN 0 THEN 'todo'::"BoardColumnSystemNameKey"
  WHEN 1 THEN 'in_progress'::"BoardColumnSystemNameKey"
  WHEN 2 THEN 'review'::"BoardColumnSystemNameKey"
  WHEN 3 THEN 'done'::"BoardColumnSystemNameKey"
END
WHERE EXISTS (
  SELECT 1
  FROM "boards" b
  WHERE b."id" = c."board_id"
    AND b."system_name_key" = 'main'
)
  AND c."position" BETWEEN 0 AND 3;
