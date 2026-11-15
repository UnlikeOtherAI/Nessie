ALTER TABLE cloud_browser_connections ALTER COLUMN organization_id DROP NOT NULL;
ALTER TABLE cloud_browser_connections DROP CONSTRAINT cloud_browser_connections_scope_target_chk;
ALTER TABLE cloud_browser_connections ADD CONSTRAINT cloud_browser_connections_scope_target_chk CHECK (
  (scope = 'platform' AND organization_id IS NULL AND team_id IS NULL AND user_id IS NULL)
  OR (scope = 'organization' AND organization_id IS NOT NULL AND team_id IS NULL AND user_id IS NULL)
  OR (scope = 'team' AND organization_id IS NOT NULL AND team_id IS NOT NULL AND user_id IS NULL)
  OR (scope = 'user' AND organization_id IS NOT NULL AND team_id IS NULL AND user_id IS NOT NULL)
);
CREATE UNIQUE INDEX cloud_browser_connections_platform_key
  ON cloud_browser_connections (scope) WHERE scope = 'platform';

-- Retain legacy keys and contexts. The reaper still needs them to stop remote
-- work; copying them to the platform account would transfer personal custody.
-- Admission, not destructive data rewriting, enforces the new provider policy.
