-- Project guests (docs/plans/2026-12-17-project-guests). Two new tables; the
-- foreign keys briefly lock "users" and "teams", so never wait long for them.
SET lock_timeout = '5s';

CREATE TABLE "project_guest_invitations" (
  "reference" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "invited_by_user_id" UUID NOT NULL,
  "project_ids" UUID[] NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_guest_invitations_pkey" PRIMARY KEY ("reference")
);
CREATE INDEX "project_guest_invitations_team_id_idx" ON "project_guest_invitations"("team_id");
CREATE INDEX "project_guest_invitations_invited_by_user_id_idx" ON "project_guest_invitations"("invited_by_user_id");
ALTER TABLE "project_guest_invitations" ADD CONSTRAINT "project_guest_invitations_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_guest_invitations" ADD CONSTRAINT "project_guest_invitations_invited_by_user_id_fkey"
  FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "guest_setups" (
  "team_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "standing_id" TEXT NOT NULL,
  "set_up_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guest_setups_pkey" PRIMARY KEY ("team_id", "user_id")
);
CREATE INDEX "guest_setups_user_id_idx" ON "guest_setups"("user_id");
ALTER TABLE "guest_setups" ADD CONSTRAINT "guest_setups_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "guest_setups" ADD CONSTRAINT "guest_setups_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
