-- An agent's Communications list reads its delegations from each side and its
-- mailbox exchanges from each side. Each delegation arm walks its own index in
-- the list's (activity, id) order, so a page stops after LIMIT rows; the
-- mailbox sender arm gets the organisation-led lookup its recipient arm already
-- has through (to_agent_id, status, visible_at).
CREATE INDEX "agent_delegations_org_coordinator_updated_idx"
  ON "agent_delegations"("organization_id", "coordinator_agent_id", "updated_at" DESC, "id" DESC);

CREATE INDEX "agent_delegations_org_target_updated_idx"
  ON "agent_delegations"("organization_id", "target_agent_id", "updated_at" DESC, "id" DESC);

CREATE INDEX "agent_mailbox_messages_org_from_agent_idx"
  ON "agent_mailbox_messages"("organization_id", "from_agent_id");
