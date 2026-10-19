-- One MCP connection may work in more than one team.
--
-- A credential stays anchored to the team it was approved in (its own
-- team_id / project_id / uoa_identity). Further teams are rows here, each with
-- that team's own project and UOA identity, recorded by the approver from a
-- real session in that team: a team's UOA identity is proof captured at a UOA
-- login and bills that team, so it is never derived from another team's.
-- Every MCP call names one team and runs entirely inside it.
--
-- Additive only.

ALTER TABLE "agent_authorization_requests" ADD COLUMN "pending_teams" JSONB;

CREATE TABLE "agent_authorization_teams" (
  "request_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "uoa_identity" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_authorization_teams_pkey" PRIMARY KEY ("request_id", "team_id")
);

ALTER TABLE "agent_authorization_teams"
  ADD CONSTRAINT "agent_authorization_teams_request_id_fkey"
  FOREIGN KEY ("request_id") REFERENCES "agent_authorization_requests"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "agent_access_credential_teams" (
  "credential_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "uoa_identity" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_access_credential_teams_pkey" PRIMARY KEY ("credential_id", "team_id")
);

ALTER TABLE "agent_access_credential_teams"
  ADD CONSTRAINT "agent_access_credential_teams_credential_id_fkey"
  FOREIGN KEY ("credential_id") REFERENCES "agent_access_credentials"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
