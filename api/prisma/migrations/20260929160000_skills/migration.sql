-- The skills directory (docs/standards/skills.md): one directory per
-- organisation, a skill's sealed deep.agent artifact beside its source, its
-- text reference files, and one row per (agent, skill) that is switched on.
-- Additive only: nothing before this migration reads these tables.

-- 1. Where a skill comes from.
CREATE TYPE "SkillKind" AS ENUM ('curated', 'custom');

-- 2. The directory. `curated_slug` is the blueprint a curated row
--    instantiates (one per organisation, like `agents.system_slug`); a custom
--    skill leaves it NULL, and Postgres treats NULLs as distinct in the unique
--    index. `tool_ids` and `rules` are text arrays, never JSON blobs, so a
--    query can read them without a parse.
CREATE TABLE "skills" (
    "id" UUID NOT NULL,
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
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "skills_organization_id_id_key" ON "skills"("organization_id", "id");
CREATE UNIQUE INDEX "skills_organization_id_slug_key" ON "skills"("organization_id", "slug");
CREATE UNIQUE INDEX "skills_organization_id_curated_slug_key" ON "skills"("organization_id", "curated_slug");
CREATE INDEX "skills_organization_id_archived_at_name_idx" ON "skills"("organization_id", "archived_at", "name");

ALTER TABLE "skills" ADD CONSTRAINT "skills_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. A skill's text files, opened by the agent on demand; never prompt text.
CREATE TABLE "skill_references" (
    "id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "content_hash" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_references_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "skill_references_skill_id_name_key" ON "skill_references"("skill_id", "name");

ALTER TABLE "skill_references" ADD CONSTRAINT "skill_references_skill_id_fkey"
    FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. A row means the skill is on for the agent. Both foreign keys carry the
--    organisation (`agents(organization_id, id)`, `skills(organization_id, id)`,
--    the `agent_specialists` pattern), so an agent can only be paired with a
--    skill of its own directory. An archived skill keeps its rows — an
--    archive is a mark, not a delete; agents are soft-deleted, so the
--    cascade fires only when a row itself goes.
CREATE TABLE "agent_skills" (
    "organization_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "enabled_by_actor_type" TEXT NOT NULL,
    "enabled_by_actor_id" TEXT NOT NULL,
    "enabled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_skills_pkey" PRIMARY KEY ("agent_id", "skill_id")
);

CREATE INDEX "agent_skills_skill_id_idx" ON "agent_skills"("skill_id");
CREATE INDEX "agent_skills_organization_id_agent_id_idx" ON "agent_skills"("organization_id", "agent_id");

ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_organization_id_agent_id_fkey"
    FOREIGN KEY ("organization_id", "agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_organization_id_skill_id_fkey"
    FOREIGN KEY ("organization_id", "skill_id") REFERENCES "skills"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
