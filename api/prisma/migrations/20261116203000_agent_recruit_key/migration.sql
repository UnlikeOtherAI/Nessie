SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- The Nessie recruit an agent was hired as (docs/standards/nessie-recruits.md).
-- Null for every other agent. One live agent per team and key: a deleted agent
-- (deleted_at set) no longer holds it, so the team can hire the recruit again.
ALTER TABLE agents ADD COLUMN recruit_key TEXT;
ALTER TABLE agents ADD CONSTRAINT agents_recruit_key_length
  CHECK (recruit_key IS NULL OR char_length(recruit_key) BETWEEN 1 AND 80);
CREATE UNIQUE INDEX agents_team_recruit_key_live ON agents (team_id, recruit_key)
  WHERE recruit_key IS NOT NULL AND deleted_at IS NULL;
