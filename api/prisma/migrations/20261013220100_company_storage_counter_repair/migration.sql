-- Forward correction of the committed checkpoint. No historical migration is rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- Existing event writers finish before the recount. New writers wait until the
-- corrected trigger AND complete recount commit together, including rollout-gap events.
LOCK TABLE "storage_usage_events" IN SHARE ROW EXCLUSIVE MODE;

-- Also supports a checkpoint fixture that already had the measurement-version column.
ALTER TABLE "organization_storage_usage" ADD COLUMN IF NOT EXISTS "database_measure_version" INTEGER;

CREATE OR REPLACE FUNCTION "record_company_blob_usage"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "organization_storage_usage" ("organization_id")
  VALUES (NEW."organization_id") ON CONFLICT ("organization_id") DO NOTHING;
  UPDATE "organization_storage_usage" SET
    "blob_bytes" = "blob_bytes" + NEW."delta_bytes",
    "revision" = "revision" + 1,
    "updated_at" = CURRENT_TIMESTAMP
  WHERE "organization_id" = NEW."organization_id";
  RETURN NEW;
END;
$$;

DROP TRIGGER "record_company_blob_usage" ON "storage_usage_events";
CREATE TRIGGER "record_company_blob_usage"
AFTER INSERT ON "storage_usage_events"
FOR EACH ROW EXECUTE FUNCTION "record_company_blob_usage"();

INSERT INTO "organization_storage_usage" ("organization_id")
SELECT "id" FROM "organizations" ON CONFLICT ("organization_id") DO NOTHING;
UPDATE "organization_storage_usage" u SET
  "blob_bytes" = COALESCE((SELECT SUM(e."delta_bytes") FROM "storage_usage_events" e
    WHERE e."organization_id" = u."organization_id"), 0),
  "revision" = "revision" + 1, "updated_at" = CURRENT_TIMESTAMP;
COMMIT;
