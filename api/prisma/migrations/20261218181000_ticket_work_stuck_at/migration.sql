-- The parking a piece of ticket work's `stuck` news belongs to
-- (docs/standards/ticket-work.md → "Started-work acknowledgement"): set when
-- the work is parked for a reason only a person can clear, null when it is
-- parked quietly. News keyed by another parking finds it different and posts
-- nothing. Nullable and unread by older code: additive.
ALTER TABLE agent_ticket_work ADD COLUMN stuck_at timestamp(3) NULL;
