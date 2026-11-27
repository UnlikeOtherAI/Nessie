-- Two opt-in scopes for Finance through the MCP server
-- (docs/standards/paired-agents.md, "Finance"). Existing requests and
-- credentials keep their exact scope arrays; this grants and backfills nothing.
ALTER TYPE "AgentAccessScope" ADD VALUE 'finance_read';
ALTER TYPE "AgentAccessScope" ADD VALUE 'finance_write';
