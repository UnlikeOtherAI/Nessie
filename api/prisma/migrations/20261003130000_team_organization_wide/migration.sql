-- An organisation-wide team: a team like any other whose members are everyone
-- in the organisation. Set only when the team is created; no existing team is
-- one (docs/standards/team-model.md → organisation-wide teams).
ALTER TABLE "teams" ADD COLUMN "organization_wide" BOOLEAN NOT NULL DEFAULT false;

-- The organisation-wide team a session entered, so a refresh lands back in it
-- rather than in the team the identity provider proves.
ALTER TABLE "auth_sessions" ADD COLUMN "organization_wide_team_id" UUID;
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_organization_wide_team_id_fkey" FOREIGN KEY ("organization_wide_team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;
