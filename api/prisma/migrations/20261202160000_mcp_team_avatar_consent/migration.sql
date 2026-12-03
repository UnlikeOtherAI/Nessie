ALTER TABLE "agent_authorization_requests" ADD COLUMN "team_avatar_upload" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "uoa_assurance_credentials" ADD COLUMN "team_avatar_upload" BOOLEAN NOT NULL DEFAULT false;
