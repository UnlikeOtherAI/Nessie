CREATE TABLE "hubspot_sync_connections" (
  "id" UUID NOT NULL, "organization_id" UUID NOT NULL, "team_id" UUID NOT NULL,
  "portal_id" TEXT NOT NULL, "connection_ref" TEXT NOT NULL, "config" JSONB NOT NULL,
  "connected" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hubspot_sync_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hubspot_sync_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hubspot_sync_connections_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "hubspot_sync_connections_organization_id_team_id_key" ON "hubspot_sync_connections"("organization_id", "team_id");
CREATE TABLE "hubspot_sync_links" (
  "id" UUID NOT NULL, "connection_id" UUID NOT NULL, "object_group" TEXT NOT NULL,
  "hubspot_id" TEXT NOT NULL, "deepcrm_id" UUID NOT NULL, "baseline" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hubspot_sync_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hubspot_sync_links_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "hubspot_sync_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "hubspot_sync_links_connection_id_object_group_hubspot_id_key" ON "hubspot_sync_links"("connection_id", "object_group", "hubspot_id");
CREATE UNIQUE INDEX "hubspot_sync_links_connection_id_object_group_deepcrm_id_key" ON "hubspot_sync_links"("connection_id", "object_group", "deepcrm_id");
CREATE TABLE "hubspot_sync_runs" (
  "id" UUID NOT NULL, "connection_id" UUID NOT NULL, "requester_user_id" UUID NOT NULL,
  "portal_id" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'scanning', "config" JSONB NOT NULL, "cursor" JSONB NOT NULL,
  "scanned" INTEGER NOT NULL DEFAULT 0, "done" INTEGER NOT NULL DEFAULT 0, "error_code" TEXT,
  "lease_token" UUID, "lease_until" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hubspot_sync_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hubspot_sync_runs_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "hubspot_sync_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "hubspot_sync_runs_connection_id_created_at_idx" ON "hubspot_sync_runs"("connection_id", "created_at");
CREATE UNIQUE INDEX "hubspot_sync_runs_one_active" ON "hubspot_sync_runs"("connection_id") WHERE "state" NOT IN ('completed', 'stopped', 'failed');
CREATE TABLE "hubspot_sync_items" (
  "id" UUID NOT NULL, "run_id" UUID NOT NULL, "object_group" TEXT NOT NULL, "source_side" TEXT NOT NULL,
  "source_id" TEXT NOT NULL, "target_id" TEXT, "source_stamp" TEXT NOT NULL, "target_stamp" TEXT,
  "candidate_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "state" TEXT NOT NULL DEFAULT 'review',
  "decision" JSONB, "operation" JSONB, "reason" TEXT, "error_code" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hubspot_sync_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hubspot_sync_items_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "hubspot_sync_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "hubspot_sync_items_run_id_object_group_source_side_source_id_key" ON "hubspot_sync_items"("run_id", "object_group", "source_side", "source_id");
CREATE INDEX "hubspot_sync_items_run_id_state_id_idx" ON "hubspot_sync_items"("run_id", "state", "id");
