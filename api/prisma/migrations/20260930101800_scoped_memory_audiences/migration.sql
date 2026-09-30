-- UOA membership is admitted upstream. Product audience checks never read a membership mirror.
CREATE FUNCTION public.thought_audience_is_scoped(
 input_audience_type public."ThoughtAudienceType",input_audience_id uuid,input_organization_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,security AS $scope$
 SELECT COALESCE(s IS NOT NULL AND s->>'organizationId'=input_organization_id::text
  AND input_audience_id IS NOT NULL AND CASE input_audience_type
   WHEN 'organization' THEN input_audience_id=input_organization_id
   WHEN 'team' THEN input_audience_id::text=s->>'teamId'
   WHEN 'user' THEN input_audience_id::text=s->>'principalId'
    OR EXISTS(SELECT 1 FROM public.channel_members cm WHERE cm.user_id=input_audience_id)
    OR EXISTS(SELECT 1 FROM public.project_members pm WHERE pm.user_id=input_audience_id)
   WHEN 'project' THEN EXISTS(SELECT 1 FROM public.projects p WHERE p.id=input_audience_id AND p.deleted_at IS NULL)
   WHEN 'channel' THEN EXISTS(SELECT 1 FROM public.channels c WHERE c.id=input_audience_id AND c.deleted_at IS NULL)
   ELSE false END,false)
 FROM (SELECT security.verified_scope() AS s) admitted
$scope$;
ALTER FUNCTION public.thought_audience_is_scoped(public."ThoughtAudienceType",uuid,uuid) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION public.thought_audience_is_scoped(public."ThoughtAudienceType",uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thought_audience_is_scoped(public."ThoughtAudienceType",uuid,uuid) TO nessie_runtime;

CREATE OR REPLACE FUNCTION public.thought_requester_has_access(
 requester_user_id uuid,audience_type public."ThoughtAudienceType",audience_id uuid,organization_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,security AS $requester$
 SELECT COALESCE(s IS NOT NULL AND s->>'principalId'=requester_user_id::text
  AND s->>'principalKind'='user' AND public.thought_audience_is_scoped(audience_type,audience_id,organization_id)
  AND CASE audience_type
   WHEN 'user' THEN audience_id=requester_user_id
   WHEN 'organization' THEN true
   WHEN 'team' THEN true
   WHEN 'channel' THEN EXISTS(SELECT 1 FROM public.channels c WHERE c.id=audience_id
    AND (c.visibility='public' OR EXISTS(SELECT 1 FROM public.channel_members cm
     WHERE cm.channel_id=c.id AND cm.user_id=requester_user_id)))
   WHEN 'project' THEN EXISTS(SELECT 1 FROM public.projects p WHERE p.id=audience_id
    AND (p.visibility='public' OR EXISTS(SELECT 1 FROM public.project_members pm
     WHERE pm.project_id=p.id AND pm.user_id=requester_user_id)))
   ELSE false END,false)
 FROM (SELECT security.verified_scope() AS s) admitted
$requester$;

CREATE OR REPLACE FUNCTION public.thought_audience_member_ids(
 input_audience_type public."ThoughtAudienceType",input_audience_id uuid,input_organization_id uuid
) RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE SECURITY INVOKER
 SET search_path=pg_catalog,public,security AS $members$
 -- Only exact product resource memberships are enumerable. An org/team is not a local identity directory.
 SELECT input_audience_id WHERE input_audience_type='user'
  AND public.thought_audience_is_scoped(input_audience_type,input_audience_id,input_organization_id)
 UNION
 SELECT cm.user_id FROM public.channel_members cm JOIN public.channels c ON c.id=cm.channel_id
  WHERE input_audience_type='channel' AND cm.channel_id=input_audience_id AND c.visibility<>'public'
   AND public.thought_audience_is_scoped(input_audience_type,input_audience_id,input_organization_id)
 UNION
 SELECT pm.user_id FROM public.project_members pm JOIN public.projects p ON p.id=pm.project_id
  WHERE input_audience_type='project' AND pm.project_id=input_audience_id AND p.visibility<>'public'
   AND public.thought_audience_is_scoped(input_audience_type,input_audience_id,input_organization_id)
$members$;

CREATE OR REPLACE FUNCTION public.thought_audience_is_subset(
 current_audience_type public."ThoughtAudienceType",current_audience_id uuid,
 source_audience_type public."ThoughtAudienceType",source_audience_id uuid,input_organization_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER
 SET search_path=pg_catalog,public,security AS $subset$
 SELECT COALESCE(
  public.thought_audience_is_scoped(current_audience_type,current_audience_id,input_organization_id)
  AND public.thought_audience_is_scoped(source_audience_type,source_audience_id,input_organization_id)
  AND (
   (current_audience_type=source_audience_type AND current_audience_id=source_audience_id)
   -- These memories remain team rows. Organisation wording never widens RLS or creates an org directory.
   OR source_audience_type IN ('organization','team')
   OR (source_audience_type='channel' AND EXISTS(SELECT 1 FROM public.channels c
    WHERE c.id=source_audience_id AND c.visibility='public'))
   OR (source_audience_type='project' AND EXISTS(SELECT 1 FROM public.projects p
    WHERE p.id=source_audience_id AND p.visibility='public'))
   OR (EXISTS(SELECT 1 FROM public.thought_audience_member_ids(
     current_audience_type,current_audience_id,input_organization_id))
    AND NOT EXISTS(
     SELECT 1 FROM public.thought_audience_member_ids(
      current_audience_type,current_audience_id,input_organization_id) current_member
     WHERE NOT EXISTS(SELECT 1 FROM public.thought_audience_member_ids(
      source_audience_type,source_audience_id,input_organization_id) source_member
      WHERE source_member.user_id=current_member.user_id)
    ))
  ),false)
$subset$;

CREATE OR REPLACE FUNCTION public.thought_audience_compatible_with_output(
 memory_audience_type public."ThoughtAudienceType",memory_audience_id uuid,
 output_audience_type public."ThoughtAudienceType",output_audience_id uuid,organization_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER
 SET search_path=pg_catalog,public,security AS $compatible$
 SELECT public.thought_audience_is_subset(output_audience_type,output_audience_id,
  memory_audience_type,memory_audience_id,organization_id)
$compatible$;

CREATE OR REPLACE FUNCTION public.channel_audience_within_team(output_channel_id uuid,target_team_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,security AS $channel_team$
 SELECT COALESCE(target_team_id::text=security.verified_scope()->>'teamId'
  AND EXISTS(SELECT 1 FROM public.channels c WHERE c.id=output_channel_id AND c.team_id=target_team_id),false)
$channel_team$;

CREATE OR REPLACE FUNCTION public.channel_audience_within_project(output_channel_id uuid,target_project_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,security AS $channel_project$
 SELECT EXISTS(SELECT 1 FROM public.channels c WHERE c.id=output_channel_id AND c.project_id=target_project_id)
  AND public.thought_audience_is_subset('channel',output_channel_id,'project',target_project_id,
   (security.verified_scope()->>'organizationId')::uuid)
$channel_project$;

CREATE OR REPLACE FUNCTION public.team_audience_within_project(output_team_id uuid,target_project_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,security AS $team_project$
 SELECT COALESCE(output_team_id::text=security.verified_scope()->>'teamId'
  AND EXISTS(SELECT 1 FROM public.projects p WHERE p.id=target_project_id AND p.team_id=output_team_id
   AND p.visibility='public' AND p.deleted_at IS NULL),false)
$team_project$;

UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
 AND p.proname IN ('thought_requester_has_access','thought_audience_member_ids','thought_audience_is_subset',
  'thought_audience_compatible_with_output','channel_audience_within_team','channel_audience_within_project',
  'team_audience_within_project') AND r.schema_name=n.nspname AND r.object_name=p.proname
 AND r.object_kind='function' AND r.signature=p.proargtypes::text;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'public',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
 AND p.proname='thought_audience_is_scoped';
