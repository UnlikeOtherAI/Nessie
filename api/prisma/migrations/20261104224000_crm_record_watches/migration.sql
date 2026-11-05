CREATE TABLE "comms_crm_record_watches" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "authority_id" UUID NOT NULL,
  "object_id" UUID NOT NULL,
  "record_id" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "level" TEXT NOT NULL,
  "criteria" TEXT NOT NULL DEFAULT '',
  "target" TEXT NOT NULL,
  "agent_id" UUID,
  "authorizer_origin" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "cursor" TEXT NOT NULL,
  "health" TEXT NOT NULL DEFAULT 'ok',
  "checked_at" TIMESTAMP(3),
  "matched_at" TIMESTAMP(3),
  "next_check_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "comms_crm_record_watches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "crm_record_watch_level" CHECK ("level" IN ('any', 'structure', 'significant', 'custom')),
  CONSTRAINT "crm_record_watch_target" CHECK ("target" IN ('me', 'agent')),
  CONSTRAINT "crm_record_watch_health" CHECK ("health" IN
    ('ok', 'unavailable', 'needs_sign_in', 'agent_unavailable', 'criteria_unavailable')),
  CONSTRAINT "crm_record_watch_cursor" CHECK ("cursor" ~ '^[0-9]+$'),
  CONSTRAINT "crm_record_watch_criteria" CHECK ("level" <> 'custom' OR length(btrim("criteria")) > 0),
  CONSTRAINT "crm_record_watch_revision" CHECK ("revision" > 0),
  CONSTRAINT "crm_record_watch_org_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "crm_record_watch_team_fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "crm_record_watch_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "crm_record_watch_authority_fk" FOREIGN KEY ("authority_id") REFERENCES "comms_crm_authorities"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "crm_record_watch_agent_fk" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "crm_record_watch_owner_record_key"
  ON "comms_crm_record_watches"("user_id", "authority_id", "object_id", "record_id");
CREATE INDEX "crm_record_watch_due_idx"
  ON "comms_crm_record_watches"("enabled", "next_check_at");
CREATE INDEX "crm_record_watch_scope_idx"
  ON "comms_crm_record_watches"("organization_id", "team_id", "user_id");
CREATE TABLE "comms_crm_watch_deliveries" (
  "id" UUID NOT NULL,
  "watch_id" UUID NOT NULL,
  "event_key" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "comms_crm_watch_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "crm_watch_delivery_watch_fk" FOREIGN KEY ("watch_id") REFERENCES "comms_crm_record_watches"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "crm_record_watch_delivery_event_key"
  ON "comms_crm_watch_deliveries"("watch_id", "event_key");
