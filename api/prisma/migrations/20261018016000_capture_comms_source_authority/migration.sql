-- No backfill: an existing account or later login cannot recreate the original grant.
ALTER TABLE comms_connections ADD COLUMN authorization_origin JSONB;
ALTER TABLE mailbox_connections ADD COLUMN authorization_origin JSONB;
ALTER TABLE comms_endpoints ADD COLUMN monitor_authorization_origin JSONB;
ALTER TABLE comms_endpoint_agent_access ADD COLUMN authorization_origin JSONB;
ALTER TABLE comms_questions ADD COLUMN answer_authorization_origin JSONB;
ALTER TABLE comms_endpoints ADD COLUMN monitor_authority_revision INTEGER NOT NULL DEFAULT 0;
