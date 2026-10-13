-- Product-owned byte measurements only; commercial standing remains in UOA.
CREATE TABLE "organization_storage_usage" (
  "organization_id" UUID PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "blob_bytes" BIGINT NOT NULL DEFAULT 0,
  "database_bytes" BIGINT,
  "database_measured_at" TIMESTAMP(3),
  "database_measure_version" INTEGER,
  "revision" BIGINT NOT NULL DEFAULT 0,
  "measurement_token" UUID,
  "measurement_lease_until" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_storage_usage_nonnegative" CHECK ("blob_bytes" >= 0 AND "database_bytes" >= 0)
);

-- One-time migration of the existing FileService ledger. No request scans it.
INSERT INTO "organization_storage_usage" ("organization_id", "blob_bytes")
SELECT o."id", GREATEST(COALESCE(SUM(e."delta_bytes"), 0), 0)
FROM "organizations" o
LEFT JOIN "storage_usage_events" e ON e."organization_id" = o."id"
GROUP BY o."id";

CREATE INDEX "organization_storage_usage_due_idx"
ON "organization_storage_usage" ("database_measured_at", "measurement_lease_until");

-- FileService's signed event and the immediate counter commit or roll back together,
-- including deletes and scope transfers. Database CONTENT is measured daily only.
CREATE FUNCTION "record_company_blob_usage"() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER "record_company_blob_usage"
AFTER INSERT ON "storage_usage_events"
FOR EACH ROW EXECUTE FUNCTION "record_company_blob_usage"();
