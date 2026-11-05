ALTER TABLE "run_tool_effects" ADD COLUMN "arguments_hash" TEXT;
ALTER TABLE "comms_crm_create_attempts" ADD CONSTRAINT "crm_create_attempt_org_fk"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_crm_create_attempts" ADD CONSTRAINT "crm_create_attempt_team_fk"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
