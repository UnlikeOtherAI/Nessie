-- Job-scoped lead and pre-approval design calls use the existing delegation
-- lifecycle. Keep its status and depth constraints unchanged.
ALTER TABLE "agent_delegations"
  DROP CONSTRAINT "agent_delegations_kind_check",
  ADD CONSTRAINT "agent_delegations_kind_check"
    CHECK ("kind" IN ('specialist', 'temporary', 'lead', 'design'));
