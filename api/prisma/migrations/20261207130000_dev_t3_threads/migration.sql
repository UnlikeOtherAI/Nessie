CREATE TABLE "dev_environments" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "team_id" UUID NOT NULL REFERENCES "teams"("id") ON DELETE CASCADE,
  "instance_id" UUID NOT NULL UNIQUE REFERENCES "mcp_server_instances"("id") ON DELETE CASCADE,
  "machine_id" UUID REFERENCES "executors"("id") ON DELETE SET NULL,
  UNIQUE ("id", "organization_id", "team_id")
);
CREATE INDEX "dev_environments_team_idx" ON "dev_environments" ("organization_id", "team_id");

CREATE TABLE "dev_thread_links" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "environment_id" UUID NOT NULL,
  "task_id" UUID NOT NULL REFERENCES "tasks"("id") ON DELETE CASCADE,
  "project_id" UUID NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "remote_project_id" TEXT NOT NULL,
  "thread_id" TEXT,
  "request_key" UUID NOT NULL,
  "request_digest" TEXT NOT NULL,
  "credential_digest" TEXT NOT NULL,
  "role" TEXT NOT NULL CHECK ("role" IN ('implementer','reviewer','helper')),
  "parent_id" UUID,
  "title" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'starting',
  "waiting_kind" TEXT,
  "provider" TEXT,
  "model" TEXT,
  "open_url" TEXT,
  "agent_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("environment_id","organization_id","team_id")
    REFERENCES "dev_environments" ("id","organization_id","team_id") ON DELETE CASCADE,
  UNIQUE ("id","environment_id","task_id"),
  FOREIGN KEY ("parent_id","environment_id","task_id")
    REFERENCES "dev_thread_links" ("id","environment_id","task_id"),
  UNIQUE ("run_id","request_key"),
  UNIQUE ("environment_id","thread_id")
);
CREATE INDEX "dev_thread_links_team_task_idx" ON "dev_thread_links" ("organization_id","team_id","task_id");
