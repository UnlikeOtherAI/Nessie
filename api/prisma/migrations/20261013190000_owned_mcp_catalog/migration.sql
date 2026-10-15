-- Public discovery/curation authority, projected onto the existing operational rows.
ALTER TYPE "McpAppSource" ADD VALUE 'nessie_catalog';
ALTER TABLE "mcp_catalog_entries"
  ADD COLUMN "owned_catalog_id" TEXT,
  ADD COLUMN "owned_catalog_revision" TEXT,
  ADD COLUMN "owned_catalog_sequence" BIGINT,
  ADD COLUMN "owned_catalog_material_digest" TEXT,
  ADD COLUMN "owned_catalog_lifecycle" TEXT,
  ADD COLUMN "nessie_approved" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "made_by_nessie" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "owned_catalog_evidence" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "catalog_field_ownership" JSONB NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX "mcp_catalog_entries_owned_catalog_id_key"
  ON "mcp_catalog_entries" ("owned_catalog_id");
ALTER TABLE "mcp_registry_sync_runs"
  ADD COLUMN "outcome" TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN "feed_revision" TEXT,
  ADD COLUMN "feed_sequence" BIGINT,
  ADD COLUMN "feed_digest" TEXT,
  ADD COLUMN "successful_at" TIMESTAMP(3);
CREATE INDEX "mcp_registry_sync_runs_source_successful_at_idx"
  ON "mcp_registry_sync_runs" ("source", "successful_at");

-- An old official-registry worker can remain alive during a rolling deployment.
-- It must not overwrite an adopted projection, even if its lock connection drops.
-- Local edits retain explicit ownership, including deliberately empty values.
CREATE FUNCTION "protect_owned_mcp_catalog_projection"() RETURNS TRIGGER AS $$
DECLARE field_name TEXT;
BEGIN
  IF OLD.owned_catalog_id IS NOT NULL THEN
    IF NEW.owned_catalog_id IS DISTINCT FROM OLD.owned_catalog_id THEN
      RAISE EXCEPTION 'Owned catalog identity cannot be detached or replaced';
    END IF;
    IF NEW.owned_catalog_sequence IS NULL OR NEW.owned_catalog_sequence < OLD.owned_catalog_sequence THEN
      RAISE EXCEPTION 'Owned catalog publication cannot move backwards';
    END IF;
    IF NEW.owned_catalog_sequence IS NOT DISTINCT FROM OLD.owned_catalog_sequence THEN
      IF NEW.upstream IS DISTINCT FROM OLD.upstream THEN
        RAISE EXCEPTION 'Owned catalog provenance requires a new publication';
      END IF;
      FOREACH field_name IN ARRAY ARRAY[
        'label', 'description', 'display_name', 'short_description', 'long_description',
        'vendor', 'website_url', 'documentation_url', 'repository_url', 'icon_url',
        'primary_category', 'categories', 'tags', 'aliases', 'protocol', 'auth_method',
        'auth_config', 'default_transport_config'
      ] LOOP
        IF to_jsonb(NEW)->field_name IS DISTINCT FROM to_jsonb(OLD)->field_name THEN
          NEW.catalog_field_ownership := NEW.catalog_field_ownership
            || jsonb_build_object(field_name, 'local');
        END IF;
      END LOOP;
      IF NEW.protocol IS DISTINCT FROM OLD.protocol
        OR NEW.auth_method IS DISTINCT FROM OLD.auth_method
        OR NEW.auth_config IS DISTINCT FROM OLD.auth_config
        OR NEW.default_transport_config IS DISTINCT FROM OLD.default_transport_config
      THEN
        NEW.nessie_approved := FALSE;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "protect_owned_mcp_catalog_projection"
BEFORE UPDATE ON "mcp_catalog_entries"
FOR EACH ROW EXECUTE FUNCTION "protect_owned_mcp_catalog_projection"();
