-- Legacy conversations lack provable issuer/tenant attribution. Preserve them unassigned.
ALTER TABLE site_agent_host_authorizations ADD COLUMN identity_namespace UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE site_agent_host_conversations ADD COLUMN identity_namespace UUID;
