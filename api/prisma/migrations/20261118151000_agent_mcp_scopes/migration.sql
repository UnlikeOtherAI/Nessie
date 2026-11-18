-- Two scopes for agents through the MCP server
-- (docs/standards/paired-agents.md, "Agents"). Existing requests and
-- credentials keep their exact scope arrays; this grants and backfills nothing.
ALTER TYPE "AgentAccessScope" ADD VALUE 'agents_read';
ALTER TYPE "AgentAccessScope" ADD VALUE 'agents_write';
