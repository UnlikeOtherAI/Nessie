SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- Instructions a channel manager writes for one agent on one Clients channel
-- (docs/plans/2026-11-16-sales-agent-in-app.md, part 4). Null means none.
ALTER TABLE comms_endpoint_agent_access ADD COLUMN instructions TEXT;
ALTER TABLE comms_endpoint_agent_access ADD CONSTRAINT comms_endpoint_agent_access_instructions_length
  CHECK (instructions IS NULL OR char_length(instructions) BETWEEN 1 AND 4000);
