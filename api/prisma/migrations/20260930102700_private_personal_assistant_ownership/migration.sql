-- Local private assistants retain system behavior while owning one exact human
-- and real team. Other app blueprints do not gain a private-person exception.
ALTER TABLE public.agents DROP CONSTRAINT agents_owner_requires_org_scoped_shared_agent_chk;
ALTER TABLE public.agents ADD CONSTRAINT agents_owned_active_kind_check
 CHECK(isolation_state<>'active' OR owner_user_id IS NULL OR
  (organization_id IS NOT NULL AND team_id IS NOT NULL AND
   (NOT system_managed OR (agent_kind='personal_assistant' AND surface_policy='dm_only'
    AND delegation_mode='act_as_requesting_user')))) NOT VALID;
ALTER TABLE public.agents DROP CONSTRAINT agents_private_visibility_chk;
ALTER TABLE public.agents ADD CONSTRAINT agents_private_active_owner_check
 CHECK(isolation_state<>'active' OR visibility='team' OR
  (owner_user_id IS NOT NULL AND organization_id IS NOT NULL AND team_id IS NOT NULL AND
   (NOT system_managed OR (agent_kind='personal_assistant' AND surface_policy='dm_only'
    AND delegation_mode='act_as_requesting_user')))) NOT VALID;
ALTER TABLE public.agents ADD CONSTRAINT active_personal_assistant_private_surface
 CHECK(isolation_state<>'active' OR agent_kind<>'personal_assistant' OR
  (system_managed AND owner_user_id IS NOT NULL AND organization_id IS NOT NULL AND team_id IS NOT NULL
   AND surface_policy='dm_only' AND delegation_mode='act_as_requesting_user' AND visibility='private')) NOT VALID;
CREATE POLICY private_agent_original_owner ON public.agents AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING((agent_kind<>'personal_assistant' AND visibility<>'private') OR
  (owner_user_id::text=security.verified_scope()->>'principalId'
   AND security.verified_scope()->>'principalKind'='user'))
 WITH CHECK((agent_kind<>'personal_assistant' AND visibility<>'private') OR
  (owner_user_id::text=security.verified_scope()->>'principalId'
   AND security.verified_scope()->>'principalKind'='user'));
SELECT security.record_table_contracts('public',ARRAY['agents']);
