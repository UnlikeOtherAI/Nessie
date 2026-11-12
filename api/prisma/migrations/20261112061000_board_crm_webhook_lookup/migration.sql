-- Callback tokens identify Jira's site even when the payload has no site key.
-- Shared signed callbacks use stable, bounded source pages before queueing.
CREATE INDEX "board_sources_provider_webhook_token_hash_id_idx"
  ON "board_sources" ("provider", "webhook_token_hash", "id");
CREATE INDEX "board_sources_provider_container_key_id_idx"
  ON "board_sources" ("provider", "container_key", "id");
CREATE INDEX "board_sources_provider_id_idx"
  ON "board_sources" ("provider", "id");
