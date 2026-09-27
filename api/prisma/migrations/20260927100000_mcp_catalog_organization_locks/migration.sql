-- Per-organisation app locks (docs/plans/2026-09-26-admin-ux-overhaul-build-phase-2.md,
-- "Closing follow-up: per-organisation app locks"). The catalogue entry's own
-- `locked` flag reaches everyone the entry reaches, so on an instance-wide
-- entry it is the instance administrator's alone. One row here is one
-- organisation locking a shared app for itself: its members can no longer
-- connect it themselves, and every other organisation is untouched. An entry
-- is locked for an organisation when the flag is set or its row exists.
--
-- A new table and nothing else, so the previous release's clients, which
-- never read it, keep working through the deploy window.
CREATE TABLE "mcp_catalog_organization_locks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "catalog_entry_id" UUID NOT NULL,
    "locked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" UUID NOT NULL,

    CONSTRAINT "mcp_catalog_organization_locks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mcp_catalog_organization_locks_catalog_entry_id_idx" ON "mcp_catalog_organization_locks"("catalog_entry_id");

CREATE UNIQUE INDEX "mcp_catalog_organization_locks_org_entry_key" ON "mcp_catalog_organization_locks"("organization_id", "catalog_entry_id");

ALTER TABLE "mcp_catalog_organization_locks" ADD CONSTRAINT "mcp_catalog_organization_locks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mcp_catalog_organization_locks" ADD CONSTRAINT "mcp_catalog_organization_locks_catalog_entry_id_fkey" FOREIGN KEY ("catalog_entry_id") REFERENCES "mcp_catalog_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
