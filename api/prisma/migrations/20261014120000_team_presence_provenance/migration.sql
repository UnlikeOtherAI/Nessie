-- Historical heartbeats and status templates have no provable team. Preserve
-- them with NULL provenance; only their owner may read legacy status templates.
CREATE TABLE "user_team_presence" (
  "user_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "last_seen_at" TIMESTAMP(3) NOT NULL,
  "last_active_at" TIMESTAMP(3),
  "manual_state" "UserPresenceManualState",
  "state_since" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "user_team_presence_pkey" PRIMARY KEY ("user_id", "team_id"),
  CONSTRAINT "user_team_presence_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "user_team_presence_organization_id_team_id_idx"
  ON "user_team_presence" ("organization_id", "team_id");
CREATE INDEX "user_team_presence_last_seen_at_idx" ON "user_team_presence" ("last_seen_at");
ALTER TABLE "user_statuses" ADD COLUMN "team_id" UUID;
