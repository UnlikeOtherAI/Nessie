-- CreateEnum
CREATE TYPE "SkillKind" AS ENUM ('curated', 'custom');

-- AlterTable
ALTER TABLE "agents" ADD COLUMN "skill_picker_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "skills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" "SkillKind" NOT NULL DEFAULT 'custom',
    "curated_slug" TEXT,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "artifact" JSONB NOT NULL,
    "artifact_hash" TEXT NOT NULL,
    "tool_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "rules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_by_actor_type" TEXT NOT NULL,
    "created_by_actor_id" TEXT NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "skills_curated_slug_kind_check" CHECK (
        ("kind" = 'curated' AND "curated_slug" IS NOT NULL)
        OR ("kind" = 'custom' AND "curated_slug" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "skill_references" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "skill_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL DEFAULT 'text/markdown',
    "content_hash" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_skills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "enabled_by_actor_type" TEXT NOT NULL,
    "enabled_by_actor_id" TEXT NOT NULL,
    "enabled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_skills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "skills_organization_id_slug_key" ON "skills"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "skills_organization_id_curated_slug_key" ON "skills"("organization_id", "curated_slug");

-- CreateIndex
CREATE INDEX "skills_organization_id_kind_archived_at_idx" ON "skills"("organization_id", "kind", "archived_at");

-- CreateIndex
CREATE INDEX "skills_organization_id_updated_at_idx" ON "skills"("organization_id", "updated_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "skill_references_skill_id_name_key" ON "skill_references"("skill_id", "name");

-- CreateIndex
CREATE INDEX "skill_references_skill_id_idx" ON "skill_references"("skill_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_skills_agent_id_skill_id_key" ON "agent_skills"("agent_id", "skill_id");

-- CreateIndex
CREATE INDEX "agent_skills_organization_id_agent_id_idx" ON "agent_skills"("organization_id", "agent_id");

-- CreateIndex
CREATE INDEX "agent_skills_skill_id_idx" ON "agent_skills"("skill_id");

-- AddForeignKey
ALTER TABLE "skills" ADD CONSTRAINT "skills_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_references" ADD CONSTRAINT "skill_references_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;
