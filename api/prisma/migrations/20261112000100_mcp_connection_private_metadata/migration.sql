-- Connection-owned discovery and encrypted transport placement. Existing rows
-- are moved through protectLegacyInstanceTransports using the configured key ring.
ALTER TABLE mcp_server_instances
  ADD COLUMN transport_secret_ref TEXT,
  ADD COLUMN discovered_auth JSONB,
  ADD COLUMN capability_snapshot JSONB;
