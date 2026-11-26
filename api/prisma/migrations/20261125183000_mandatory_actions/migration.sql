CREATE TABLE "mandatory_action_requirements" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" VARCHAR(40) NOT NULL,
  "target_id" UUID NOT NULL,
  "catalog_entry_id" UUID REFERENCES "mcp_catalog_entries"("id") ON DELETE CASCADE,
  "scope_type" VARCHAR(24) NOT NULL CHECK ("scope_type" IN ('team', 'project', 'organization')),
  "scope_id" UUID NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 100 CHECK ("sort_order" BETWEEN 0 AND 10000),
  CHECK ("kind" <> 'connect_app' OR ("catalog_entry_id" IS NOT NULL AND "catalog_entry_id" = "target_id")),
  CHECK ("scope_type" <> 'organization' OR "scope_id" = "organization_id")
);
CREATE UNIQUE INDEX "mandatory_action_policy_key"
  ON "mandatory_action_requirements"("organization_id", "kind", "target_id", "scope_type", "scope_id");
CREATE INDEX "mandatory_action_audience_idx" ON "mandatory_action_requirements"("organization_id", "scope_type", "scope_id");
