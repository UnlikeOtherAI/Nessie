-- A null checkpoint starts the walk at the first page, including for existing writers.
-- Old workers leave the field alone during a rolling upgrade.
ALTER TABLE dev_thread_links ADD COLUMN ticket_history_scan jsonb;
