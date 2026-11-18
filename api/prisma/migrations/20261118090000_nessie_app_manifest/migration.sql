-- Nessie's own apps (docs/standards/app-store.md → "Nessie's apps"): the rows
-- the deploy-time manifest sync writes from `packages/nessie-apps/apps/*.json`.
-- `nessie_app_kind` marks a row as the manifest's, `nessie_app_hash` is the
-- content the sync last wrote (an unchanged entry writes nothing), and
-- `nessie_app_retired_at` records an entry removed from the manifest: the row
-- is unpublished and hidden, never deleted, so connections keep their reference.
CREATE TYPE "NessieAppKind" AS ENUM ('api', 'builtin', 'connector', 'first_party', 'product');

ALTER TABLE "mcp_catalog_entries"
  ADD COLUMN "nessie_app_kind" "NessieAppKind",
  ADD COLUMN "nessie_app_hash" TEXT,
  ADD COLUMN "nessie_app_retired_at" TIMESTAMP(3),
  ADD COLUMN "endpoint_key" TEXT;

CREATE INDEX "mcp_catalog_entries_nessie_app_kind_idx" ON "mcp_catalog_entries" ("nessie_app_kind");

-- A remote's fixed endpoint as one comparable string: the scheme and host
-- lower-cased, a default port dropped, the path without trailing slashes, and
-- no query or fragment. Apps listing hides an instance-wide public row whose
-- key equals a Nessie connector's, so Nessie's row is the one offered. A
-- template (`addressTemplate`) has no fixed endpoint and no key.
CREATE OR REPLACE FUNCTION "mcp_catalog_endpoint_key"(config jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN parts IS NULL THEN NULL ELSE
    lower(parts[1]) || '://'
      || regexp_replace(lower(parts[2]), CASE lower(parts[1]) WHEN 'https' THEN ':443$' ELSE ':80$' END, '')
      || regexp_replace(parts[3], '/+$', '')
  END
  FROM (SELECT regexp_match(config ->> 'url', '^(https?)://([^/?#@]+)([^?#]*)', 'i') AS parts) AS matched
$$;

-- Trigger-maintained like `search_vector`, so every writer (the manifest sync,
-- the owned-catalogue projection, a curator) leaves a row with its key.
CREATE OR REPLACE FUNCTION "mcp_catalog_entries_endpoint_key_refresh"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW."endpoint_key" := "mcp_catalog_endpoint_key"(NEW."default_transport_config");
  RETURN NEW;
END
$$;

CREATE TRIGGER "mcp_catalog_entries_endpoint_key_trg"
  BEFORE INSERT OR UPDATE OF "default_transport_config" ON "mcp_catalog_entries"
  FOR EACH ROW
  EXECUTE FUNCTION "mcp_catalog_entries_endpoint_key_refresh"();

UPDATE "mcp_catalog_entries"
  SET "endpoint_key" = "mcp_catalog_endpoint_key"("default_transport_config")
  WHERE "mcp_catalog_endpoint_key"("default_transport_config") IS NOT NULL;

CREATE INDEX "mcp_catalog_entries_endpoint_key_idx" ON "mcp_catalog_entries" ("endpoint_key");
