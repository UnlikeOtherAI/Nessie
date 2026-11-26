-- Existing programs and pending approvals must pair again under the new consent model.
UPDATE uoa_assurance_credentials SET revoked_at = CURRENT_TIMESTAMP WHERE kind = 'agent_grant' AND revoked_at IS NULL;
DELETE FROM agent_authorization_requests;
-- Expire outstanding actions and keep their requester alongside completed decisions.
ALTER TABLE approval_requests ADD COLUMN retired_credential_id uuid;
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_one_asker;
UPDATE approval_requests SET status = 'expired', resolved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
WHERE agent_access_credential_id IS NOT NULL AND status = 'pending';
UPDATE approval_requests SET retired_credential_id = agent_access_credential_id, agent_access_credential_id = NULL
WHERE agent_access_credential_id IS NOT NULL;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_one_asker CHECK (
  num_nonnulls(agent_id, agent_access_credential_id, retired_credential_id) = 1
  AND (retired_credential_id IS NULL OR status <> 'pending')
);
DELETE FROM agent_access_credentials;
ALTER TABLE agent_access_credentials ADD COLUMN resource_origin text;
ALTER TABLE agent_access_credentials ADD COLUMN resource_team_id text;
ALTER TABLE agent_access_credentials ADD COLUMN all_teams boolean NOT NULL DEFAULT false;
ALTER TABLE agent_authorization_requests ADD COLUMN all_teams boolean NOT NULL DEFAULT false;
ALTER TABLE uoa_assurance_credentials ADD COLUMN all_teams boolean NOT NULL DEFAULT false;
ALTER TABLE agent_access_credentials
  ADD COLUMN reached_org_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN blocked_org_ids uuid[] NOT NULL DEFAULT '{}';
