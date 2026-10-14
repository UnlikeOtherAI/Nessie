-- Credential-authority cutover: never run over a live legacy API/worker/poller.
-- Deployment persists its external compatibility floor and proves every old
-- holder stopped BEFORE this transaction. Epoch fencing alone cannot stop an
-- old refresh, whose vault write precedes its database CAS.
BEGIN;

-- Include derived names as well as pointers: a crash after a vault write and
-- before pointer/payload publication must not strand a renewable token.
INSERT INTO model_subscription_vault_tombstones
  (id, organization_id, user_id, vault_secret_name, last_error, updated_at)
SELECT gen_random_uuid(), organization_id, user_id, name,
  'server_codex_retirement: pending deletion', CURRENT_TIMESTAMP
FROM (
  SELECT s.organization_id, s.user_id, c.vault_secret_name AS name
  FROM model_subscriptions s JOIN model_subscription_credentials c ON c.subscription_id = s.id
  WHERE s.provider = 'openai-codex'
  UNION
  SELECT organization_id, user_id, 'model-subscription-' || id::text
  FROM model_subscriptions WHERE provider = 'openai-codex'
  UNION
  SELECT organization_id, user_id, payload->>'pendingSecretName'
  FROM model_subscription_auth_states WHERE provider = 'openai-codex'
  UNION
  SELECT organization_id, user_id, 'pending-' || token
  FROM model_subscription_auth_states WHERE provider = 'openai-codex'
) pointers
WHERE name IS NOT NULL AND name <> '';

DELETE FROM model_subscription_credentials c USING model_subscriptions s
WHERE c.subscription_id = s.id AND s.provider = 'openai-codex';

UPDATE model_subscriptions SET status = 'disconnected',
  credential_epoch = credential_epoch + 1, refresh_claimed_at = NULL,
  health_reason = 'provider_rejected', health_revision = health_revision + 1,
  health_detail = 'Connect ChatGPT on your computer and choose its model in this agent’s settings.',
  updated_at = CURRENT_TIMESTAMP
WHERE provider = 'openai-codex';

-- Consume and remove device codes, account claims and all pending authority.
UPDATE model_subscription_auth_states SET consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP),
  poll_lease_until = NULL, next_poll_at = NULL, payload = '{"retired":true}'::jsonb
WHERE provider = 'openai-codex';

-- Defence in depth against accidentally starting a mixed generation. This does
-- not replace the external stop proof: old processes can write the vault first.
CREATE FUNCTION reject_server_codex_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'model_subscriptions' THEN
    IF NEW.provider = 'openai-codex' AND NEW.status <> 'disconnected' THEN
      RAISE EXCEPTION 'Server Codex retired: a computer connection is required';
    END IF;
  ELSIF TG_TABLE_NAME = 'model_subscription_auth_states' THEN
    IF NEW.provider = 'openai-codex' AND (NEW.consumed_at IS NULL OR NEW.payload <> '{"retired":true}'::jsonb) THEN
      RAISE EXCEPTION 'Server Codex device authorization retired';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM model_subscriptions WHERE id = NEW.subscription_id AND provider = 'openai-codex') THEN
      RAISE EXCEPTION 'Server Codex credential authority retired';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER server_codex_account_fence BEFORE INSERT OR UPDATE ON model_subscriptions
FOR EACH ROW EXECUTE FUNCTION reject_server_codex_authority();
CREATE TRIGGER server_codex_device_fence BEFORE INSERT OR UPDATE ON model_subscription_auth_states
FOR EACH ROW EXECUTE FUNCTION reject_server_codex_authority();
CREATE TRIGGER server_codex_credential_fence BEFORE INSERT OR UPDATE ON model_subscription_credentials
FOR EACH ROW EXECUTE FUNCTION reject_server_codex_authority();

COMMIT;
