CREATE TABLE "project_autonomous_drives" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'off',
  "max_parallel" INTEGER,
  "authorized_by_user_id" UUID NOT NULL,
  "authorized_by_message_id" UUID,
  "authorized_by_origin" JSONB,
  "authorized_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "note" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "project_autonomous_drives_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_autonomous_drives_mode_check"
    CHECK ("mode" IN ('off', 'steady', 'high', 'max')),
  CONSTRAINT "project_autonomous_drives_max_parallel_check"
    CHECK ("max_parallel" IS NULL OR ("max_parallel" >= 0 AND "max_parallel" <= 16)),
  CONSTRAINT "project_autonomous_drives_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_autonomous_drives_agent_id_fkey"
    FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_autonomous_drives_authorized_by_user_id_fkey"
    FOREIGN KEY ("authorized_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "project_autonomous_drives_project_agent_key"
  ON "project_autonomous_drives"("project_id", "agent_id");

CREATE INDEX "project_autonomous_drives_org_team_idx"
  ON "project_autonomous_drives"("organization_id", "team_id");

CREATE INDEX "project_autonomous_drives_mode_idx"
  ON "project_autonomous_drives"("mode");
