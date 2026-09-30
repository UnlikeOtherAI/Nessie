ALTER TABLE "agent_app_connection_requests"
  ADD COLUMN "recovery_credential_ref" TEXT,
  ADD COLUMN "recovery_resumed_at" TIMESTAMP(3);

CREATE TABLE "agent_trigger_mcp_dependencies" (
  "trigger_id" UUID NOT NULL REFERENCES "agent_triggers"("id") ON DELETE CASCADE,
  "instance_id" UUID NOT NULL REFERENCES "mcp_server_instances"("id") ON DELETE CASCADE,
  "credential_ref" TEXT NOT NULL,
  "paused_health_revision" INTEGER,
  PRIMARY KEY ("trigger_id", "instance_id")
);
CREATE INDEX "agent_trigger_mcp_dependencies_instance_id_credential_ref_idx"
  ON "agent_trigger_mcp_dependencies"("instance_id", "credential_ref");
CREATE TABLE "mcp_credential_failures" (
  "instance_id" UUID NOT NULL REFERENCES "mcp_server_instances"("id") ON DELETE CASCADE,
  "credential_ref" TEXT NOT NULL,
  "failed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("instance_id", "credential_ref")
);
