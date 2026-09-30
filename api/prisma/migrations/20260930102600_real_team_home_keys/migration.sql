-- Each writable home belongs to one actual real team. Legacy rows retain
-- their bytes and sealed state; they cannot suppress a new admitted home.
DROP INDEX public.projects_organization_channel_root_key;
CREATE UNIQUE INDEX projects_team_channel_root_key
 ON public.projects(organization_id,team_id)
 WHERE channel_root=true AND isolation_state='active';
DROP INDEX public.agents_personal_assistant_organization_id_key;
CREATE UNIQUE INDEX agents_personal_assistant_team_user_key
 ON public.agents(organization_id,team_id,owner_user_id)
 WHERE agent_kind='personal_assistant' AND system_managed=true AND isolation_state='active';
ALTER TABLE public.agents ADD CONSTRAINT active_personal_assistant_owner_required
 CHECK(isolation_state<>'active' OR agent_kind<>'personal_assistant' OR NOT system_managed OR owner_user_id IS NOT NULL) NOT VALID;
DROP INDEX public.agents_organization_id_system_slug_key;
CREATE UNIQUE INDEX agents_organization_id_team_id_system_slug_key
 ON public.agents(organization_id,team_id,system_slug) WHERE isolation_state='active';
DROP INDEX public.channels_dm_key_key;
CREATE UNIQUE INDEX channels_organization_id_team_id_dm_key_key
 ON public.channels(organization_id,team_id,dm_key) WHERE isolation_state='active';
SELECT security.record_table_contracts('public',ARRAY['projects','agents','channels']);
