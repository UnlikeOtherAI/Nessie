SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- The pictures of a template's agents (docs/standards/agent-templates.md →
-- "Pictures"): one per agent and house style, or `own` for the picture an
-- agent came with in no house style. A hire copies the one in its team's
-- style. The bytes are ordinary attachments in the team of the superuser who
-- uploaded or drew them.
CREATE TABLE "agent_template_portraits" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "member_id" TEXT NOT NULL,
    "style" TEXT NOT NULL,
    "attachment_id" UUID NOT NULL,
    "background_color" TEXT,
    "origin" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_template_portraits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_template_portraits_origin" CHECK ("origin" IN ('package', 'drawn'))
);

CREATE UNIQUE INDEX "agent_template_portraits_template_id_member_id_style_key"
  ON "agent_template_portraits"("template_id", "member_id", "style");
CREATE INDEX "agent_template_portraits_attachment_id_idx" ON "agent_template_portraits"("attachment_id");

ALTER TABLE "agent_template_portraits" ADD CONSTRAINT "agent_template_portraits_template_id_fkey"
  FOREIGN KEY ("template_id") REFERENCES "agent_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_template_portraits" ADD CONSTRAINT "agent_template_portraits_attachment_id_fkey"
  FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
