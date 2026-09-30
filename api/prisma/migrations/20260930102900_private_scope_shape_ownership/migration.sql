-- Scope selectors describe product audiences; they cannot erase canonical Team.
ALTER TABLE public.cloud_browser_connections DROP CONSTRAINT cloud_browser_connections_scope_target_chk;
ALTER TABLE public.cloud_browser_connections ADD CONSTRAINT cloud_browser_connections_active_scope_shape
 CHECK(isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL AND
  ((scope IN ('organization','team') AND user_id IS NULL) OR (scope='user' AND user_id IS NOT NULL)))) NOT VALID;
ALTER TABLE public.mailbox_connections DROP CONSTRAINT mailbox_connections_scope_chk;
ALTER TABLE public.mailbox_connections ADD CONSTRAINT mailbox_connections_active_owner_shape
 CHECK(isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)) NOT VALID;
ALTER TABLE public.scoped_settings DROP CONSTRAINT scoped_settings_scope_target_chk;
ALTER TABLE public.scoped_settings ADD CONSTRAINT scoped_settings_active_kind_shape
 CHECK(isolation_state<>'active' OR
  (data_kind='ORG_ACCESS_SETTING' AND scope='organization' AND organization_id IS NOT NULL AND team_id IS NULL AND user_id IS NULL) OR
  (data_kind='TEAM_SETTING_OR_PERSON_TEAM_SETTING' AND organization_id IS NOT NULL AND team_id IS NOT NULL AND
   ((scope='team' AND user_id IS NULL) OR (scope='user' AND user_id IS NOT NULL)))) NOT VALID;
SELECT security.record_table_contracts('public',ARRAY['cloud_browser_connections','mailbox_connections','scoped_settings']);
