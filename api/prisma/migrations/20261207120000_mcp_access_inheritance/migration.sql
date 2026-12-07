ALTER TABLE "users" ADD COLUMN "mcp_access_inheritance_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "agent_access_credentials" ADD COLUMN "access_scopes" "AgentAccessScope"[] NOT NULL DEFAULT ARRAY[]::"AgentAccessScope"[];
