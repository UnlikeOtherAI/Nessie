BEGIN;
ALTER TABLE outbox_requests ADD COLUMN planning_token TEXT;
ALTER TABLE outbox_items ADD COLUMN intent_id TEXT, ADD COLUMN intent_digest TEXT;

-- Preserve the replay fences used by older clients while allowing distinct named intents.
CREATE UNIQUE INDEX outbox_requests_legacy_title_key ON outbox_requests(created_in_run_id, title)
  WHERE planning_token IS NULL;
CREATE UNIQUE INDEX outbox_items_legacy_address_key ON outbox_items(request_id, recipient_address)
  WHERE intent_id IS NULL;
CREATE UNIQUE INDEX outbox_requests_created_in_run_id_planning_token_key ON outbox_requests(created_in_run_id, planning_token);
CREATE UNIQUE INDEX outbox_items_request_id_intent_id_key ON outbox_items(request_id, intent_id);
DROP INDEX outbox_requests_created_in_run_id_title_key;
DROP INDEX outbox_items_request_id_recipient_address_key;

CREATE TABLE outbox_agent_mutations (
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  key TEXT NOT NULL, operation TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(team_id, agent_id, key)
);
CREATE TABLE outbox_prepare_mutations (
  request_id UUID NOT NULL REFERENCES outbox_requests(id) ON DELETE CASCADE,
  key TEXT NOT NULL, digest TEXT NOT NULL, result JSONB NOT NULL, PRIMARY KEY(request_id, key)
);
CREATE TABLE outbox_revision_mutations (
  item_id UUID NOT NULL REFERENCES outbox_items(id) ON DELETE CASCADE,
  key TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(item_id, key)
);
COMMIT;
