-- Prisma requires the defining side of this one-to-one composite relation
-- to carry the same composite uniqueness as its target. The agent-id unique
-- index in the preceding immutable migration already prevents duplicates.
CREATE UNIQUE INDEX "site_agent_installations_organization_id_agent_id_key"
  ON "site_agent_installations"("organization_id", "agent_id");
