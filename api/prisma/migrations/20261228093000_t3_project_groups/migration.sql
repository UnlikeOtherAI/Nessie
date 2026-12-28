-- The last known group decision for a T3 session. Null means nobody has decided yet.
-- Old workers leave the field alone during a rolling upgrade.
ALTER TABLE dev_thread_links ADD COLUMN group_state jsonb;
