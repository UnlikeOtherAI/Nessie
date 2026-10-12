CREATE TABLE "platform_skills" (
  "id" UUID NOT NULL, "slug" TEXT NOT NULL, "name" TEXT NOT NULL, "description" TEXT NOT NULL,
  "category" TEXT NOT NULL, "revision" INTEGER NOT NULL DEFAULT 0, "published_release_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_skills_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_skills_slug_key" ON "platform_skills"("slug");
CREATE TABLE "platform_skill_pages" (
  "id" UUID NOT NULL, "skill_id" UUID NOT NULL, "parent_page_id" UUID, "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL, "path" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'draft',
  "revision" INTEGER NOT NULL DEFAULT 0, "published_version_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_skill_pages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_skill_pages_kind_check" CHECK ("kind" IN ('folder','document')),
  CONSTRAINT "platform_skill_pages_status_check" CHECK ("status" IN ('draft','published','archived')),
  CONSTRAINT "platform_skill_pages_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "platform_skills"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_skill_pages_parent_page_id_fkey" FOREIGN KEY ("parent_page_id") REFERENCES "platform_skill_pages"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "platform_skill_pages_skill_id_path_key" ON "platform_skill_pages"("skill_id", "path");
CREATE INDEX "platform_skill_pages_skill_id_parent_page_id_id_idx" ON "platform_skill_pages"("skill_id", "parent_page_id", "id");
CREATE TABLE "platform_skill_versions" (
  "id" UUID NOT NULL, "page_id" UUID NOT NULL, "version_number" INTEGER NOT NULL,
  "body" TEXT NOT NULL, "author_id" TEXT NOT NULL, "author_type" TEXT NOT NULL DEFAULT 'user', "change_comment" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_skill_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_skill_versions_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "platform_skill_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_skill_versions_page_id_version_number_key" ON "platform_skill_versions"("page_id", "version_number");
CREATE TABLE "platform_skill_releases" (
  "id" UUID NOT NULL, "skill_id" UUID NOT NULL, "name" TEXT NOT NULL, "description" TEXT NOT NULL,
  "category" TEXT NOT NULL, "documents" JSONB NOT NULL, "revoked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_skill_releases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_skill_releases_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "platform_skills"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "platform_skill_releases_skill_id_created_at_idx" ON "platform_skill_releases"("skill_id", "created_at");
CREATE TABLE "platform_skill_audit" (
  "id" UUID NOT NULL, "skill_id" UUID NOT NULL, "actor_id" TEXT NOT NULL,
  "action" TEXT NOT NULL, "page_id" UUID, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_skill_audit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_skill_audit_skill_id_created_at_idx" ON "platform_skill_audit"("skill_id", "created_at");
