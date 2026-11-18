SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- The ready-made sub-agent an agent was made from
-- (docs/standards/specialist-teams.md, "Ready-made sub-agents"). Null for
-- every other agent. Nullable with no default, so this is a catalogue-only
-- change on existing rows.
ALTER TABLE agents ADD COLUMN sub_agent_template TEXT;
ALTER TABLE agents ADD CONSTRAINT agents_sub_agent_template_length
  CHECK (sub_agent_template IS NULL OR char_length(sub_agent_template) BETWEEN 1 AND 80);
