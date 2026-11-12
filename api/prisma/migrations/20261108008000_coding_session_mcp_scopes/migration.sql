-- New scopes are opt-in. Existing requests and credentials retain their exact
-- scope arrays; this migration does not grant or backfill either permission.
ALTER TYPE "AgentAccessScope" ADD VALUE 'coding_sessions_read';
ALTER TYPE "AgentAccessScope" ADD VALUE 'coding_sessions_execute';
