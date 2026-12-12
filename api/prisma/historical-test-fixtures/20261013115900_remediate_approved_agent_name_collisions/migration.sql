-- Explicitly approved on 2026-10-13: the oldest retains the name; newer
-- duplicates receive (2), increasing only when that suffix is already reserved.
CREATE TABLE "agent_name_remediations" (
  "id" UUID NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  "agent_id" UUID NOT NULL,
  "old_name" TEXT NOT NULL,
  "new_name" TEXT NOT NULL,
  "migration_key" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "agent_name_remediations_agent_id_migration_key_key"
  ON "agent_name_remediations" ("agent_id", "migration_key");
DO $$ DECLARE duplicate RECORD; candidate TEXT; suffix INTEGER; BEGIN
  -- Lock before the uniqueness index is installed so another writer cannot
  -- claim a suffix or add a collision while this bounded remediation runs.
  LOCK TABLE "agents" IN SHARE ROW EXCLUSIVE MODE;
  FOR duplicate IN
    SELECT * FROM (
      SELECT "id", "team_id", "name", "created_at", row_number() OVER (
        PARTITION BY "team_id", lower(normalize(btrim("name"), NFKC))
        ORDER BY "created_at", "id"
      ) AS position
      FROM "agents" WHERE "deleted_at" IS NULL AND "parent_agent_id" IS NULL
        AND NOT "system_managed" AND "team_id" IS NOT NULL
    ) ranked WHERE position > 1 ORDER BY "created_at", "id"
  LOOP
    suffix := 2;
    LOOP
      candidate := btrim(duplicate."name") || ' (' || suffix || ')';
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM "agents" WHERE "team_id" = duplicate."team_id"
          AND "deleted_at" IS NULL AND "parent_agent_id" IS NULL AND NOT "system_managed"
          AND lower(normalize(btrim("name"), NFKC)) = lower(normalize(candidate, NFKC))
      );
      suffix := suffix + 1;
    END LOOP;
    INSERT INTO "agent_name_remediations" ("agent_id", "old_name", "new_name", "migration_key")
      VALUES (duplicate."id", duplicate."name", candidate, '20261013115900');
    UPDATE "agents" SET "name" = candidate, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = duplicate."id";
  END LOOP;
END $$;
