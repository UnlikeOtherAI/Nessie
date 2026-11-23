-- Two scopes for the team calendar through the MCP server
-- (docs/standards/paired-agents.md, "Calendar"). Existing requests and
-- credentials keep their exact scope arrays; this grants and backfills nothing.
ALTER TYPE "AgentAccessScope" ADD VALUE 'calendar_read';
ALTER TYPE "AgentAccessScope" ADD VALUE 'calendar_write';
