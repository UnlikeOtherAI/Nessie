CREATE TABLE "ticket_comment_publications" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "approval_id" UUID,
  "state" TEXT NOT NULL DEFAULT 'staging',
  "files" JSONB NOT NULL DEFAULT '[]',
  "uploaded_assets" JSONB NOT NULL DEFAULT '[]',
  "provider_comment" JSONB,
  "comment_id" UUID,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ticket_comment_publications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ticket_comment_publications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ticket_comment_publications_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ticket_comment_publications_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "approval_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ticket_comment_publications_approval_id_key" ON "ticket_comment_publications"("approval_id");
CREATE INDEX "ticket_comment_publications_organization_id_team_id_owner_user_id_idx" ON "ticket_comment_publications"("organization_id", "team_id", "owner_user_id");
CREATE INDEX "ticket_comment_publications_state_expires_at_idx" ON "ticket_comment_publications"("state", "expires_at");
