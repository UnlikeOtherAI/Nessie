ALTER TABLE disclosure_grants ADD COLUMN grant_actor_context JSONB;
ALTER TABLE scope_disclosure_grants ADD COLUMN grant_actor_context JSONB;

-- Existing rows deliberately stay null. Only an explicit share can capture
-- its real original authorisation; no current account link can supply it.
