SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- Agent templates (docs/standards/agent-templates.md): the teams of agents
-- Nessie offers, as a platform superuser edits and publishes them. Global
-- content with no tenant, like a platform skill. A built-in key with no row
-- here is offered from the definition in code.
CREATE TABLE "agent_templates" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "published_release_id" UUID,
    "created_by" TEXT NOT NULL,
    "updated_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_templates_key_length" CHECK (char_length("key") BETWEEN 2 AND 40)
);

CREATE TABLE "agent_template_releases" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "package" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "review_id" UUID NOT NULL,
    "published_by" TEXT NOT NULL,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_template_releases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_templates_key_key" ON "agent_templates"("key");
CREATE UNIQUE INDEX "agent_templates_published_release_id_key" ON "agent_templates"("published_release_id");
CREATE UNIQUE INDEX "agent_template_releases_template_id_number_key"
  ON "agent_template_releases"("template_id", "number");

ALTER TABLE "agent_template_releases" ADD CONSTRAINT "agent_template_releases_template_id_fkey"
  FOREIGN KEY ("template_id") REFERENCES "agent_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_templates" ADD CONSTRAINT "agent_templates_published_release_id_fkey"
  FOREIGN KEY ("published_release_id") REFERENCES "agent_template_releases"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- The safety check that vets skills and apps also vets a package.
ALTER TABLE catalog_content_reviews DROP CONSTRAINT catalog_content_review_subject;
ALTER TABLE catalog_content_reviews ADD CONSTRAINT catalog_content_review_subject
  CHECK (subject_kind IN ('skill_bundle', 'mcp_app', 'agent_package'));
