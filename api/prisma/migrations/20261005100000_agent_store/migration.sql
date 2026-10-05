-- The Agent Store: listings, their versions and items, the publisher's finding
-- decisions, and installs (docs/plans/2026-10-05-agent-store/03-architecture.md
-- → "Tables"). Additive only: five new enums and five new tables, nothing an
-- existing build reads or writes.

-- ─── Enums ───

CREATE TYPE "AgentListingAudience" AS ENUM ('team', 'organization', 'global');

CREATE TYPE "AgentListingStatus" AS ENUM ('draft', 'listed', 'withdrawn', 'removed');

CREATE TYPE "AgentListingVersionStatus" AS ENUM (
    'preparing',
    'failed',
    'draft',
    'in_review',
    'changes_requested',
    'published',
    'superseded',
    'rejected',
    'discarded'
);

CREATE TYPE "AgentListingItemKind" AS ENUM (
    'listing',
    'identity',
    'working_rules',
    'document',
    'memory',
    'checklist',
    'schedule'
);

CREATE TYPE "AgentListingItemState" AS ENUM ('pending', 'checking', 'checked', 'unprepared');

-- ─── Tables ───

CREATE TABLE "agent_listings" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "source_agent_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "status" "AgentListingStatus" NOT NULL DEFAULT 'draft',
    "audience" "AgentListingAudience",
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT 'other',
    "show_publisher" BOOLEAN NOT NULL DEFAULT false,
    "avatar_attachment_id" UUID,
    "avatar_background_color" TEXT,
    "published_version_id" UUID,
    "install_count" INTEGER NOT NULL DEFAULT 0,
    "requires_review" BOOLEAN NOT NULL DEFAULT false,
    "search_vector" tsvector,
    "withdrawn_at" TIMESTAMP(3),
    "withdrawn_by_user_id" UUID,
    "removed_at" TIMESTAMP(3),
    "removed_by_user_id" UUID,
    "removal_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_listings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_listing_versions" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "AgentListingVersionStatus" NOT NULL DEFAULT 'preparing',
    "audience" "AgentListingAudience" NOT NULL,
    "show_publisher" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "change_note" TEXT,
    "config" JSONB NOT NULL,
    "selection" JSONB,
    "counts" JSONB NOT NULL,
    "failure" TEXT,
    "avatar_attachment_id" UUID,
    "gate_digest" TEXT,
    "scanner_version" INTEGER NOT NULL DEFAULT 1,
    "review_model" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "submitted_by_user_id" UUID,
    "review_decision" TEXT,
    "review_note" TEXT,
    "reviewed_by_user_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_listing_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_listing_items" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "kind" "AgentListingItemKind" NOT NULL,
    "title" TEXT NOT NULL,
    "document_role" TEXT,
    "memory_kind" TEXT,
    "folder" TEXT,
    "position" INTEGER NOT NULL,
    "state" "AgentListingItemState" NOT NULL DEFAULT 'pending',
    "included" BOOLEAN NOT NULL DEFAULT true,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "source_ref" JSONB,
    "source_text" TEXT,
    "prepared_text" TEXT NOT NULL DEFAULT '',
    "prepared_digest" TEXT NOT NULL DEFAULT '',
    "structure" JSONB,
    "removed" JSONB NOT NULL DEFAULT '{}',
    "findings" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_listing_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_listing_finding_decisions" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "finding_id" TEXT NOT NULL,
    "item_digest" TEXT NOT NULL,
    "decided_by_user_id" UUID NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_listing_finding_decisions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_listing_installs" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "installed_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_listing_installs_pkey" PRIMARY KEY ("id")
);

-- ─── Indexes ───

CREATE UNIQUE INDEX "agent_listings_slug_key" ON "agent_listings"("slug");
CREATE UNIQUE INDEX "agent_listings_source_agent_id_key" ON "agent_listings"("source_agent_id");
CREATE UNIQUE INDEX "agent_listings_published_version_id_key" ON "agent_listings"("published_version_id");
CREATE INDEX "agent_listings_status_audience_category_idx" ON "agent_listings"("status", "audience", "category");
CREATE INDEX "agent_listings_organization_id_team_id_idx" ON "agent_listings"("organization_id", "team_id");

CREATE UNIQUE INDEX "agent_listing_versions_listing_id_number_key"
    ON "agent_listing_versions"("listing_id", "number");
CREATE INDEX "agent_listing_versions_status_submitted_at_idx"
    ON "agent_listing_versions"("status", "submitted_at");

CREATE INDEX "agent_listing_items_version_id_position_idx" ON "agent_listing_items"("version_id", "position");

CREATE UNIQUE INDEX "agent_listing_finding_decisions_item_id_finding_id_key"
    ON "agent_listing_finding_decisions"("item_id", "finding_id");
CREATE INDEX "agent_listing_finding_decisions_version_id_idx" ON "agent_listing_finding_decisions"("version_id");

CREATE UNIQUE INDEX "agent_listing_installs_agent_id_key" ON "agent_listing_installs"("agent_id");
CREATE INDEX "agent_listing_installs_listing_id_team_id_idx" ON "agent_listing_installs"("listing_id", "team_id");
CREATE INDEX "agent_listing_installs_version_id_idx" ON "agent_listing_installs"("version_id");

-- One open version per listing, so there is one draft to return to and one
-- thing in review (01-product.md → P3). A partial index, which `@@unique`
-- cannot express, so it lives here and not in the schema. A second concurrent
-- "Publish a new version" loses on this index, not on a read-then-write race.
CREATE UNIQUE INDEX "agent_listing_versions_one_open_per_listing_key"
    ON "agent_listing_versions"("listing_id")
    WHERE "status" IN ('preparing', 'failed', 'draft', 'in_review', 'changes_requested');

-- ─── Foreign keys ───
--
-- A listing and an install are tenant rows and cascade with their organisation
-- and team. Versions, items and decisions belong to their parent. The source
-- agent and an install's agent have no foreign key: agents are soft-deleted,
-- so "gone" is `agents.deleted_at`, read when the listing is. A published
-- version cannot be deleted while its listing points at it; the listing's own
-- cascade deletes the listing row before its versions, so it passes.

ALTER TABLE "agent_listings" ADD CONSTRAINT "agent_listings_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_listings" ADD CONSTRAINT "agent_listings_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_listings" ADD CONSTRAINT "agent_listings_avatar_attachment_id_fkey"
    FOREIGN KEY ("avatar_attachment_id") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "agent_listings" ADD CONSTRAINT "agent_listings_published_version_id_fkey"
    FOREIGN KEY ("published_version_id") REFERENCES "agent_listing_versions"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "agent_listing_versions" ADD CONSTRAINT "agent_listing_versions_listing_id_fkey"
    FOREIGN KEY ("listing_id") REFERENCES "agent_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_listing_versions" ADD CONSTRAINT "agent_listing_versions_avatar_attachment_id_fkey"
    FOREIGN KEY ("avatar_attachment_id") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "agent_listing_items" ADD CONSTRAINT "agent_listing_items_version_id_fkey"
    FOREIGN KEY ("version_id") REFERENCES "agent_listing_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "agent_listing_finding_decisions" ADD CONSTRAINT "agent_listing_finding_decisions_version_id_fkey"
    FOREIGN KEY ("version_id") REFERENCES "agent_listing_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_listing_finding_decisions" ADD CONSTRAINT "agent_listing_finding_decisions_item_id_fkey"
    FOREIGN KEY ("item_id") REFERENCES "agent_listing_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An install keeps its listing and version as history. NO ACTION, deferred to
-- commit: an organisation that added its own listing loses the listing and the
-- install in one cascading delete, and an immediate check would pass or fail
-- on the order Postgres happens to fire the two cascades in. An install held
-- by another organisation still refuses the delete when the transaction ends.
ALTER TABLE "agent_listing_installs" ADD CONSTRAINT "agent_listing_installs_listing_id_fkey"
    FOREIGN KEY ("listing_id") REFERENCES "agent_listings"("id")
    ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "agent_listing_installs" ADD CONSTRAINT "agent_listing_installs_version_id_fkey"
    FOREIGN KEY ("version_id") REFERENCES "agent_listing_versions"("id")
    ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "agent_listing_installs" ADD CONSTRAINT "agent_listing_installs_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_listing_installs" ADD CONSTRAINT "agent_listing_installs_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Checks ───
--
-- The closed lists are the contract's (`@nessie/schemas` agent-store.ts):
-- AGENT_STORE_CATEGORIES, AGENT_STORE_DOCUMENT_ROLES, AGENT_STORE_MEMORY_KINDS.
-- Text with a CHECK rather than an enum, as the plan has it.

ALTER TABLE "agent_listings" ADD CONSTRAINT "agent_listings_category_check"
    CHECK ("category" IN (
        'sales', 'support', 'marketing', 'engineering', 'operations', 'finance',
        'people', 'research', 'writing', 'personal', 'other'
    ));

-- A listing has an audience exactly while it is listed: a withdrawn or removed
-- listing reaches nobody, and a listed one always says how far.
ALTER TABLE "agent_listings" ADD CONSTRAINT "agent_listings_audience_listed_check"
    CHECK (("audience" IS NOT NULL) = ("status" = 'listed'));

ALTER TABLE "agent_listing_versions" ADD CONSTRAINT "agent_listing_versions_category_check"
    CHECK ("category" IN (
        'sales', 'support', 'marketing', 'engineering', 'operations', 'finance',
        'people', 'research', 'writing', 'personal', 'other'
    ));

-- A document's role and a memory's kind are set exactly on their own kind.
ALTER TABLE "agent_listing_items" ADD CONSTRAINT "agent_listing_items_document_role_check"
    CHECK (
        ("document_role" IS NOT NULL) = ("kind" = 'document')
        AND ("document_role" IS NULL
            OR "document_role" IN ('knowledge', 'template', 'example', 'procedure', 'experience'))
    );
ALTER TABLE "agent_listing_items" ADD CONSTRAINT "agent_listing_items_memory_kind_check"
    CHECK (
        ("memory_kind" IS NOT NULL) = ("kind" = 'memory')
        AND ("memory_kind" IS NULL
            OR "memory_kind" IN ('procedure', 'template', 'example', 'experience'))
    );

-- ─── Search ───
--
-- Modelled on `mcp_catalog_entries_search_vector_refresh`
-- (20260829090000_mcp_app_store_catalogue). A trigger rather than a GENERATED
-- column, for the same reasons: it fires on every insert and update, so the
-- vector cannot drift from the row it describes, and it carries no
-- immutability requirement. Name is A, role and summary B, category C, and
-- the description D, so a name match always outranks any number of
-- description hits. Identifier-ish fields use the `simple` dictionary so a
-- name is not stemmed into a different word; prose uses `english`.
CREATE OR REPLACE FUNCTION "agent_listings_search_vector_refresh"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."search_vector" :=
    setweight(to_tsvector('simple', coalesce(NEW."name", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW."role", '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW."summary", '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(NEW."category", '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."description", '')), 'D');
  RETURN NEW;
END;
$$;

CREATE TRIGGER "agent_listings_search_vector_trg"
  BEFORE INSERT OR UPDATE ON "agent_listings"
  FOR EACH ROW
  EXECUTE FUNCTION "agent_listings_search_vector_refresh"();

CREATE INDEX "agent_listings_search_vector_idx"
  ON "agent_listings" USING GIN ("search_vector");

-- Trigram index on the name so a mistyped query can still fall back to
-- similarity when the tsquery finds nothing. The extension already exists
-- from the app catalogue; asking again keeps this migration self-contained.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "agent_listings_name_trgm_idx"
  ON "agent_listings" USING GIN (lower("name") gin_trgm_ops);
