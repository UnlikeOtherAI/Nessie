ALTER TABLE "agent_cards" ADD COLUMN "portrait_request" JSONB;

CREATE TABLE "personal_assistant_portraits" (
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "attachment_id" UUID NOT NULL,
    "background_color" TEXT NOT NULL,
    CONSTRAINT "personal_assistant_portraits_pkey" PRIMARY KEY ("organization_id", "user_id")
);

CREATE UNIQUE INDEX "personal_assistant_portraits_attachment_id_key"
    ON "personal_assistant_portraits"("attachment_id");
CREATE INDEX "personal_assistant_portraits_user_id_idx" ON "personal_assistant_portraits"("user_id");

ALTER TABLE "personal_assistant_portraits" ADD CONSTRAINT "personal_assistant_portraits_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "personal_assistant_portraits" ADD CONSTRAINT "personal_assistant_portraits_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "personal_assistant_portraits" ADD CONSTRAINT "personal_assistant_portraits_attachment_id_fkey"
    FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "agents"
SET "avatar_attachment_id" = NULL, "avatar_background_color" = NULL, "avatar_origin" = NULL, "avatar_style" = NULL
WHERE "agent_kind" = 'personal_assistant';
