-- Capture existing names before replacing the mutable category string.
CREATE TEMP TABLE "catalog_category_backfill" ON COMMIT DROP AS
SELECT id AS skill_id, category AS name FROM platform_skills;

-- AlterTable
ALTER TABLE "platform_skills" DROP COLUMN "category",
ADD COLUMN     "category_id" UUID,
ADD COLUMN     "default_load_mode" TEXT,
ADD COLUMN     "endorsed_digest" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'community',
ADD COLUMN     "source" JSONB;

-- AlterTable
ALTER TABLE "platform_skill_releases" ADD COLUMN     "endorsed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'community',
ADD COLUMN     "review_id" UUID,
ADD COLUMN     "source" JSONB;

-- AlterTable
ALTER TABLE "mcp_catalog_entries" ADD COLUMN     "active_content_review_id" UUID,
ADD COLUMN     "content_origin" TEXT,
ADD COLUMN     "curated_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "curation_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "endorsed_digest" TEXT;

-- CreateTable
CREATE TABLE "platform_skill_categories" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_skill_categories_pkey" PRIMARY KEY ("id")
);

INSERT INTO platform_skill_categories (id, slug, name, updated_at)
SELECT md5('nessie:skill-category:' || name)::uuid,
       'category-' || md5(name), name, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT name FROM catalog_category_backfill) AS categories;

UPDATE platform_skills AS skill SET category_id = category.id
FROM catalog_category_backfill AS old, platform_skill_categories AS category
WHERE old.skill_id = skill.id AND category.name = old.name;
ALTER TABLE platform_skills ALTER COLUMN category_id SET NOT NULL;

-- Existing authorship comes from the actual platform seed author, not a trust badge.
UPDATE platform_skills AS skill SET origin = 'nessie'
WHERE EXISTS (SELECT 1 FROM platform_skill_pages AS page
  JOIN platform_skill_versions AS version ON version.page_id = page.id
  WHERE page.skill_id = skill.id AND version.author_id = 'nessie-platform');
UPDATE platform_skill_releases AS release SET origin = skill.origin
FROM platform_skills AS skill WHERE release.skill_id = skill.id;
UPDATE mcp_catalog_entries SET content_origin = 'nessie'
WHERE app_source = 'nessie' AND trust_level = 'nessie';

-- CreateTable
CREATE TABLE "agent_skill_policies" (
    "agent_id" UUID NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'all_published',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_skill_policies_pkey" PRIMARY KEY ("agent_id")
);

-- CreateTable
CREATE TABLE "agent_skill_selections" (
    "agent_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "load_mode" TEXT NOT NULL,

    CONSTRAINT "agent_skill_selections_pkey" PRIMARY KEY ("agent_id","skill_id")
);

-- CreateTable
CREATE TABLE "catalog_content_reviews" (
    "id" UUID NOT NULL,
    "subject_kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "scanner_version" INTEGER NOT NULL DEFAULT 1,
    "rubric_version" INTEGER NOT NULL DEFAULT 1,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "units" JSONB NOT NULL DEFAULT '[]',
    "result" JSONB,
    "model" TEXT,
    "lease_token" UUID,
    "lease_until" TIMESTAMP(3),
    "requested_by" TEXT NOT NULL,
    "request_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "catalog_content_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_app_curation_revisions" (
    "id" UUID NOT NULL,
    "app_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "review_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'draft',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_at" TIMESTAMP(3),

    CONSTRAINT "mcp_app_curation_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_curation_audit" (
    "id" UUID NOT NULL,
    "subject_kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "actor_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "catalog_curation_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_skill_categories_slug_key" ON "platform_skill_categories"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "platform_skill_categories_name_key" ON "platform_skill_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "catalog_content_reviews_request_key_key" ON "catalog_content_reviews"("request_key");

-- CreateIndex
CREATE INDEX "catalog_content_reviews_subject_kind_subject_id_digest_crea_idx" ON "catalog_content_reviews"("subject_kind", "subject_id", "digest", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_app_curation_revisions_app_id_revision_key" ON "mcp_app_curation_revisions"("app_id", "revision");

-- CreateIndex
CREATE INDEX "catalog_curation_audit_subject_kind_subject_id_created_at_idx" ON "catalog_curation_audit"("subject_kind", "subject_id", "created_at");

-- AddForeignKey
ALTER TABLE "platform_skills" ADD CONSTRAINT "platform_skills_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "platform_skill_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_skill_policies" ADD CONSTRAINT "agent_skill_policies_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_skill_selections" ADD CONSTRAINT "agent_skill_selections_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_skill_selections" ADD CONSTRAINT "agent_skill_selections_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "platform_skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_app_curation_revisions" ADD CONSTRAINT "mcp_app_curation_revisions_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "mcp_catalog_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

