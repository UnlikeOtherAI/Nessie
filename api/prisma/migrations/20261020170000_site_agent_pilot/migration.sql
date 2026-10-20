CREATE TABLE "site_agent_procedures" (
  "id" UUID PRIMARY KEY,
  "installation_id" UUID NOT NULL REFERENCES "site_agent_installations"("id") ON DELETE CASCADE,
  "source_observation_id" UUID NOT NULL UNIQUE,
  "route_template" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "site_agent_procedures_installation_id_route_template_created_idx"
  ON "site_agent_procedures"("installation_id", "route_template", "created_at");
CREATE TABLE "site_agent_page_observations" (
  "id" UUID PRIMARY KEY,
  "installation_id" UUID NOT NULL REFERENCES "site_agent_installations"("id") ON DELETE CASCADE,
  "session_id" TEXT NOT NULL,
  "instance_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_version" INTEGER NOT NULL,
  "page_epoch" UUID NOT NULL,
  "route_template" TEXT NOT NULL,
  "snapshot_hash" TEXT NOT NULL,
  "tool_names" TEXT[] NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "site_agent_page_observations_session_instance_key"
  ON "site_agent_page_observations"("installation_id", "session_id", "instance_id");
CREATE INDEX "site_agent_page_observations_expires_at_idx" ON "site_agent_page_observations"("expires_at");
CREATE TABLE "site_agent_session_quotas" (
  "installation_id" UUID NOT NULL REFERENCES "site_agent_installations"("id") ON DELETE CASCADE,
  "session_id" TEXT NOT NULL,
  "turns" INTEGER NOT NULL DEFAULT 0 CHECK ("turns" BETWEEN 0 AND 60),
  "expires_at" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("installation_id", "session_id")
);
