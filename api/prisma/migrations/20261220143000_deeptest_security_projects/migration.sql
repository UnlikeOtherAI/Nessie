-- DeepTest security projects, linked DeepTest2 investigations, and finding-to-ticket bindings.
ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "is_security_project" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "projects_org_team_security_idx"
  ON "projects"("organization_id", "team_id", "is_security_project", "deleted_at");

CREATE TABLE "security_projects" (
  "project_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "repository_host" VARCHAR(24) NOT NULL,
  "repository_label" VARCHAR(512) NOT NULL,
  "repository_url" VARCHAR(2048) NOT NULL,
  "branch" VARCHAR(255) NOT NULL,
  "encrypted_git_token" TEXT,
  "permission_declared_by_user_id" UUID NOT NULL,
  "permission_declared_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "latest_investigation_id" VARCHAR(64),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "security_projects_pkey" PRIMARY KEY ("project_id"),
  CONSTRAINT "security_projects_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "security_projects_org_team_idx" ON "security_projects"("organization_id", "team_id");

CREATE TABLE "security_project_reviews" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "investigation_id" VARCHAR(64) NOT NULL,
  "pack_name" VARCHAR(120) NOT NULL DEFAULT 'software-security',
  "branch" VARCHAR(255) NOT NULL,
  "commit" VARCHAR(64),
  "state" VARCHAR(32) NOT NULL DEFAULT 'preparing',
  "started_by_user_id" UUID NOT NULL,
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "security_project_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "security_project_reviews_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "security_project_reviews_project_investigation_key"
  ON "security_project_reviews"("project_id", "investigation_id");
CREATE INDEX "security_project_reviews_project_started_idx"
  ON "security_project_reviews"("project_id", "started_at" DESC);

CREATE TABLE "security_finding_tickets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "investigation_id" VARCHAR(64) NOT NULL,
  "finding_id" VARCHAR(64) NOT NULL,
  "task_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "security_finding_tickets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "security_finding_tickets_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "security_finding_tickets_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "security_finding_tickets_project_finding_key"
  ON "security_finding_tickets"("project_id", "finding_id");
CREATE UNIQUE INDEX "security_finding_tickets_task_id_key"
  ON "security_finding_tickets"("task_id");
