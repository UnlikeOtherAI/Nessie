-- Canonical source identifiers are captured; no content or grantor profile is copied.
CREATE FUNCTION security.notification_disclosure_metadata(kind text,parent uuid,org uuid,team uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE basis jsonb;sources jsonb;
BEGIN
 IF kind='Message' THEN
  PERFORM 1 FROM public.message_basis_scopes WHERE message_id=parent AND organization_id=org
   AND team_id=team AND isolation_state='active' ORDER BY id FOR SHARE;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('scopeType',scope_type,'scopeId',scope_id) ORDER BY scope_type,scope_id),'[]')
   INTO basis FROM public.message_basis_scopes WHERE message_id=parent AND organization_id=org AND team_id=team
    AND isolation_state='active';
  PERFORM 1 FROM public.message_disclosure_sources WHERE message_id=parent AND organization_id=org
   AND team_id=team AND isolation_state='active' ORDER BY id FOR SHARE;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('channelId',source_channel_id,'authorUserId',source_author_user_id)
   ORDER BY source_channel_id,source_author_user_id),'[]') INTO sources FROM public.message_disclosure_sources
   WHERE message_id=parent AND organization_id=org AND team_id=team AND isolation_state='active';
 ELSIF kind='KnowledgePageVersion' THEN
  PERFORM 1 FROM public.knowledge_page_version_basis_scopes WHERE version_id=parent AND organization_id=org
   AND team_id=team AND isolation_state='active' ORDER BY id FOR SHARE;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('scopeType',scope_type,'scopeId',scope_id) ORDER BY scope_type,scope_id),'[]')
   INTO basis FROM public.knowledge_page_version_basis_scopes WHERE version_id=parent AND organization_id=org
    AND team_id=team AND isolation_state='active';
  PERFORM 1 FROM public.knowledge_page_version_disclosure_sources WHERE version_id=parent AND organization_id=org
   AND team_id=team AND isolation_state='active' ORDER BY id FOR SHARE;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('channelId',source_channel_id,'authorUserId',source_author_user_id)
   ORDER BY source_channel_id,source_author_user_id),'[]') INTO sources FROM public.knowledge_page_version_disclosure_sources
   WHERE version_id=parent AND organization_id=org AND team_id=team AND isolation_state='active';
 ELSE RAISE EXCEPTION 'Original notification disclosure kind refused' USING ERRCODE='42501'; END IF;
 IF jsonb_array_length(basis)>1000 OR jsonb_array_length(sources)>1000 THEN
  RAISE EXCEPTION 'Original notification disclosure exceeds its bound' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('basis',basis,'sources',sources);
END $metadata$;
ALTER FUNCTION security.notification_disclosure_metadata(text,uuid,uuid,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_disclosure_metadata(text,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.notification_agent_reachable(target uuid,actor uuid,org uuid,team uuid,parent_kind text,parent_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $agent$
DECLARE a record;bound uuid;
BEGIN
 -- Only an actual captured Agent basis on these canonical notification parents
 -- reaches this internal reader. It is not another public intent family.
 IF parent_kind='Message' THEN
  PERFORM 1 FROM public.message_basis_scopes x WHERE x.message_id=parent_id AND x.scope_type='agent'
   AND x.scope_id=target AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
 ELSIF parent_kind='KnowledgePageVersion' THEN
  PERFORM 1 FROM public.knowledge_page_version_basis_scopes x WHERE x.version_id=parent_id AND x.scope_type='agent'
   AND x.scope_id=target AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
 ELSE RETURN false;END IF;
 IF NOT FOUND OR security.lock_notification_parent_lineage('Agent',target,
  jsonb_build_object('principalKind','user','principalId',actor,'organizationId',org,'teamId',team))
  IS DISTINCT FROM true THEN RETURN false;END IF;
 SELECT x.id,x.owner_user_id,x.parent_agent_id,x.visibility INTO a FROM public.agents x WHERE x.id=target
  AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' AND x.deleted_at IS NULL
  AND NOT x.system_managed FOR UPDATE;
 IF a.id IS NULL THEN RETURN false; END IF;
 IF a.owner_user_id=actor AND a.parent_agent_id IS NULL THEN RETURN true; END IF;
 IF a.visibility<>'team' THEN RETURN false; END IF;
 FOR bound IN SELECT x.channel_id FROM public.agent_bindings x WHERE x.agent_id=a.id AND x.organization_id=org
  AND x.team_id=team AND x.isolation_state='active' ORDER BY x.id FOR SHARE LOOP
  IF security.notification_channel_reachable(bound,actor,org,team) THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $agent$;
ALTER FUNCTION security.notification_agent_reachable(uuid,uuid,uuid,uuid,text,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_agent_reachable(uuid,uuid,uuid,uuid,text,uuid) FROM PUBLIC;

CREATE FUNCTION security.notification_disclosure_reachable(m jsonb,actor uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $basis$
DECLARE org uuid:=(m->>'organizationId')::uuid;team uuid:=(m->>'teamId')::uuid;b jsonb;member uuid;source jsonb;
BEGIN
 IF NOT m ? 'disclosure' THEN RETURN true; END IF;
 FOR b IN SELECT x FROM jsonb_array_elements(m->'disclosure'->'basis') x LOOP
  CASE b->>'scopeType'
  WHEN 'organization' THEN IF b->>'scopeId'<>org::text THEN RETURN false; END IF;
  WHEN 'team' THEN IF b->>'scopeId'<>team::text THEN RETURN false; END IF;
  WHEN 'user' THEN IF b->>'scopeId'<>actor::text THEN RETURN false; END IF;
  WHEN 'channel' THEN
   PERFORM 1 FROM public.channels WHERE id=(b->>'scopeId')::uuid AND organization_id=org AND team_id=team
    AND isolation_state='active' AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RETURN false; END IF;
   SELECT x.id INTO member FROM public.channel_members x WHERE x.channel_id=(b->>'scopeId')::uuid AND x.user_id=actor
    AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR SHARE;
   IF member IS NULL THEN RETURN false; END IF;
  WHEN 'project' THEN
   PERFORM 1 FROM public.projects WHERE id=(b->>'scopeId')::uuid AND organization_id=org AND team_id=team
    AND isolation_state='active' AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RETURN false; END IF;
   SELECT x.id INTO member FROM public.project_members x WHERE x.project_id=(b->>'scopeId')::uuid AND x.user_id=actor
    AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR SHARE;
   IF member IS NULL THEN RETURN false; END IF;
  WHEN 'agent' THEN
   IF NOT security.notification_agent_reachable((b->>'scopeId')::uuid,actor,org,team,
    CASE WHEN m->>'kind'='knowledge_published' THEN 'KnowledgePageVersion' ELSE 'Message' END,
    CASE WHEN m->>'kind'='knowledge_published' THEN (m->>'versionId')::uuid ELSE (m->>'parentId')::uuid END)
    THEN RETURN false; END IF;
  ELSE RETURN false; END CASE;
 END LOOP;
 FOR source IN SELECT x FROM jsonb_array_elements(m->'disclosure'->'sources') x LOOP
  -- A known private author and its explicit matching channel basis are mandatory.
  IF source->>'authorUserId' IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'disclosure'->'basis') b
   WHERE b->>'scopeType'='channel' AND b->>'scopeId'=source->>'channelId') THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $basis$;
ALTER FUNCTION security.notification_disclosure_reachable(jsonb,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_disclosure_reachable(jsonb,uuid) FROM PUBLIC;
