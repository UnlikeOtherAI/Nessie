-- Credential values remain exclusively in the dedicated vault.
ALTER TABLE model_subscriptions ADD COLUMN refresh_claim_id UUID;
ALTER TABLE model_subscription_auth_states ADD COLUMN lease_id UUID, ADD COLUMN lease_kind TEXT;
ALTER TABLE model_subscription_vault_tombstones
  ADD COLUMN publish_until TIMESTAMP(3),
  ADD COLUMN delete_after TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN deletion_claim_id UUID;
CREATE INDEX model_subscription_vault_tombstones_deleted_at_delete_after_idx
  ON model_subscription_vault_tombstones(deleted_at, delete_after);
