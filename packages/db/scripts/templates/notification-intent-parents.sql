-- All functions in this file are private to fixed metadata producers.
CREATE FUNCTION security.notification_parent_input(m jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $input$
 SELECT CASE m->>'kind' WHEN 'mention' THEN jsonb_build_object('kind','mention','messageId',m->>'parentId')
 WHEN 'announcement' THEN jsonb_build_object('kind','announcement','messageId',m->>'parentId')
 WHEN 'approval_requested' THEN jsonb_build_object('kind','approval_requested','approvalId',m->>'parentId')
 WHEN 'knowledge_published' THEN jsonb_build_object('kind','knowledge_published','pageId',m->>'parentId','versionId',m->>'versionId')
 WHEN 'task_assigned' THEN jsonb_build_object('kind','task_assigned','taskId',m->>'parentId','eventKey',m->>'eventKey') END
$input$;
ALTER FUNCTION security.notification_parent_input(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_parent_input(jsonb) FROM PUBLIC;

CREATE FUNCTION security.notification_channel_reachable(target uuid,actor uuid,org uuid,team uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $reach$
DECLARE c record; member uuid;
BEGIN
 SELECT x.id,x.type,x.visibility,x.system_channel_type,x.project_id INTO c FROM public.channels x
 WHERE x.id=target AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active'
  AND x.deleted_at IS NULL FOR UPDATE;
 IF c.id IS NULL THEN RETURN false; END IF;
 SELECT x.id INTO member FROM public.channel_members x WHERE x.channel_id=c.id AND x.user_id=actor
  AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
 RETURN member IS NOT NULL OR (c.visibility='public' AND c.type<>'dm' AND c.system_channel_type IS NULL);
END $reach$;
ALTER FUNCTION security.notification_channel_reachable(uuid,uuid,uuid,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_channel_reachable(uuid,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.notification_parent_metadata(input jsonb,original_control jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $parent$
DECLARE org uuid:=(original_control->>'organizationId')::uuid; team uuid:=(original_control->>'teamId')::uuid;
 actor uuid:=(original_control->>'principalId')::uuid; m jsonb; c record; h record; p record; t record; e record;
 a record; k record; v record; space record; root_kind text; root_id uuid; original_scope jsonb;
BEGIN
 IF org IS NULL OR team IS NULL OR actor IS NULL OR org::text IS DISTINCT FROM security.verified_scope()->>'organizationId'
  OR team::text IS DISTINCT FROM security.verified_scope()->>'teamId' THEN RETURN NULL; END IF;
 original_scope:=original_control||jsonb_build_object('principalKind','user','authorityKind',
  CASE original_control->>'kind' WHEN 'interactive_session' THEN 'human_session' WHEN 'job_receipt' THEN 'job_claim'
  WHEN 'sweep_receipt' THEN 'sweep_claim' ELSE original_control->>'issuerId' END);
 IF input->>'kind' IN ('mention','announcement') THEN
  SELECT x.id,x.thread_id,x.user_id,x.agent_id,x.on_behalf_of_user_id,x.root_message_id,x.created_at,x.edited_at,
   x.is_announcement,security.notification_parent_revision('Message',x.id,org,team)::text AS epoch
   INTO a FROM public.messages x WHERE x.id=(input->>'messageId')::uuid
   AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' AND x.deleted_at IS NULL FOR UPDATE;
  IF a.id IS NULL OR (input->>'kind'='announcement' AND NOT a.is_announcement) THEN RETURN NULL; END IF;
  SELECT x.id,x.channel_id INTO h FROM public.threads x WHERE x.id=a.thread_id AND x.organization_id=org
   AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
  SELECT x.id,x.project_id,x.type,x.visibility,x.system_channel_type INTO c FROM public.channels x
   WHERE x.id=h.channel_id AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active'
    AND x.deleted_at IS NULL FOR UPDATE;
  IF c.id IS NULL OR h.id IS NULL OR security.notification_channel_reachable(c.id,actor,org,team) IS DISTINCT FROM true
   THEN RETURN NULL; END IF;
  root_kind:='Message'; root_id:=a.id;
  m:=jsonb_build_object('kind',input->>'kind','parentId',a.id,'epoch',a.epoch,'organizationId',org,'teamId',team,
   'messageId',a.id,'threadId',h.id,'channelId',c.id,'projectId',c.project_id,'rootMessageId',a.root_message_id,
   'actorUserId',a.user_id,'actorAgentId',a.agent_id,'onBehalfOfUserId',a.on_behalf_of_user_id,
   'createdAt',a.created_at,'editedAt',a.edited_at,'isAnnouncement',a.is_announcement,
   'disclosure',security.notification_disclosure_metadata('Message',a.id,org,team));
 ELSIF input->>'kind'='task_assigned' THEN
  IF input->>'eventKey' !~ '^task-assigned:[0-9a-f-]{36}$' THEN RETURN NULL; END IF;
  SELECT x.id,x.project_id,x.assignee_user_id,x.updated_at,x.status,x.archived_at,
   security.notification_parent_revision('Task',x.id,org,team)::text AS epoch INTO t
   FROM public.tasks x WHERE x.id=(input->>'taskId')::uuid AND x.organization_id=org AND x.team_id=team
    AND x.isolation_state='active' AND x.archived_at IS NULL AND x.status NOT IN ('done','cancelled') FOR UPDATE;
  SELECT x.id,x.task_id,x.event_type,x.payload->>'assigneeUserId' AS assignee,x.created_at,
   security.notification_parent_revision('TaskEvent',x.id,org,team)::text AS epoch INTO e
   FROM public.task_events x WHERE x.id=substring(input->>'eventKey' FROM 15)::uuid AND x.task_id=t.id
    AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' AND x.event_type IN ('created','assigned')
    AND x.payload->>'assigneeUserId'=t.assignee_user_id::text FOR UPDATE;
  IF t.id IS NULL OR t.assignee_user_id IS NULL OR e.id IS NULL OR t.project_id IS NULL THEN RETURN NULL; END IF;
  root_kind:='Task';root_id:=t.id;
  m:=jsonb_build_object('kind','task_assigned','parentId',t.id,'epoch',t.epoch,'organizationId',org,'teamId',team,
   'taskId',t.id,'projectId',t.project_id,'assigneeUserId',t.assignee_user_id,'updatedAt',t.updated_at,
   'eventKey','task-assigned:'||e.id,'eventId',e.id,'eventEpoch',e.epoch,'eventCreatedAt',e.created_at,'status',t.status);
 ELSIF input->>'kind'='approval_requested' THEN
  SELECT x.id,x.project_id,x.channel_id,x.task_id,x.run_id,x.agent_id,x.agent_access_credential_id,
   x.required_approver_user_id,x.required_approver_role,x.updated_at,x.expires_at,
   security.notification_parent_revision('ApprovalRequest',x.id,org,team)::text AS epoch INTO a
   FROM public.approval_requests x WHERE x.id=(input->>'approvalId')::uuid AND x.organization_id=org AND x.team_id=team
    AND x.isolation_state='active' AND x.status='pending' AND x.expires_at>clock_timestamp() FOR UPDATE;
  IF a.id IS NULL OR (a.required_approver_user_id IS NULL AND a.required_approver_role IS NULL) THEN RETURN NULL; END IF;
  root_kind:='ApprovalRequest';root_id:=a.id;
  m:=jsonb_build_object('kind','approval_requested','parentId',a.id,'epoch',a.epoch,'organizationId',org,'teamId',team,
   'approvalId',a.id,'projectId',a.project_id,'channelId',a.channel_id,'taskId',a.task_id,'runId',a.run_id,
   'actorAgentId',a.agent_id,'credentialId',a.agent_access_credential_id,'requiredUserId',a.required_approver_user_id,
   'requiredRole',a.required_approver_role,'updatedAt',a.updated_at,'expiresAt',a.expires_at);
 ELSIF input->>'kind'='knowledge_published' THEN
  SELECT x.id,x.space_id,x.project_id,x.published_version_id,x.revision,x.updated_at,
   security.notification_parent_revision('KnowledgePage',x.id,org,team)::text AS epoch INTO k
   FROM public.knowledge_pages x WHERE x.id=(input->>'pageId')::uuid AND x.organization_id=org AND x.team_id=team
    AND x.isolation_state='active' AND x.deleted_at IS NULL AND x.status='published'
    AND x.published_version_id=(input->>'versionId')::uuid FOR UPDATE;
  SELECT x.id,x.page_id,x.version_number,x.created_at,
   security.notification_parent_revision('KnowledgePageVersion',x.id,org,team)::text AS epoch INTO v FROM public.knowledge_page_versions x
   WHERE x.id=k.published_version_id AND x.page_id=k.id AND x.organization_id=org AND x.team_id=team
    AND x.isolation_state='active' FOR UPDATE;
  SELECT x.id,x.project_id,x.owner_agent_id,x.visibility,x.created_by,x.updated_at INTO space FROM public.knowledge_spaces x
   WHERE x.id=k.space_id AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active'
    AND x.deleted_at IS NULL FOR UPDATE;
  IF k.id IS NULL OR v.id IS NULL OR space.id IS NULL THEN RETURN NULL; END IF;
  root_kind:='KnowledgePage';root_id:=k.id;
  m:=jsonb_build_object('kind','knowledge_published','parentId',k.id,'epoch',k.epoch,'organizationId',org,'teamId',team,
   'pageId',k.id,'versionId',v.id,'versionNumber',v.version_number,'versionEpoch',v.epoch,'revision',k.revision,
   'updatedAt',k.updated_at,'spaceId',space.id,'projectId',k.project_id,'ownerAgentId',space.owner_agent_id,
   'visibility',space.visibility,'spaceCreatedBy',space.created_by,'spaceUpdatedAt',space.updated_at,
   'disclosure',security.notification_disclosure_metadata('KnowledgePageVersion',v.id,org,team));
 ELSE RETURN NULL; END IF;
 IF security.lock_notification_parent_lineage(root_kind,root_id,original_scope) IS DISTINCT FROM true THEN RETURN NULL; END IF;
 IF m->>'projectId' IS NOT NULL THEN
  SELECT x.id,x.visibility,x.deleted_at INTO p FROM public.projects x WHERE x.id=(m->>'projectId')::uuid
   AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' AND x.deleted_at IS NULL FOR UPDATE;
  IF p.id IS NULL THEN RETURN NULL; END IF;
  m:=m||jsonb_build_object('projectVisibility',p.visibility);
 END IF;
 RETURN m;
END $parent$;
ALTER FUNCTION security.notification_parent_metadata(jsonb,jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_parent_metadata(jsonb,jsonb) FROM PUBLIC;

CREATE FUNCTION security.notification_parent_recipient(m jsonb,actor uuid,verified_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $audience$
DECLARE org uuid:=(m->>'organizationId')::uuid;team uuid:=(m->>'teamId')::uuid;kind text:=m->>'kind';
 scope jsonb; member uuid; owner_agent record; root_kind text;
BEGIN
 IF m IS NULL OR actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=actor) THEN RETURN false; END IF;
 scope:=jsonb_build_object('principalKind','user','principalId',actor,'organizationId',org,'teamId',team);
 root_kind:=CASE kind WHEN 'mention' THEN 'Message' WHEN 'announcement' THEN 'Message'
  WHEN 'task_assigned' THEN 'Task' WHEN 'approval_requested' THEN 'ApprovalRequest'
  WHEN 'knowledge_published' THEN 'KnowledgePage' END;
 IF root_kind IS NULL OR security.lock_notification_parent_lineage(root_kind,(m->>'parentId')::uuid,scope)
  IS DISTINCT FROM true THEN RETURN false; END IF;
 IF security.notification_disclosure_reachable(m,actor) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF kind IN ('mention','announcement') THEN
  RETURN security.notification_channel_reachable((m->>'channelId')::uuid,actor,org,team);
 ELSIF kind='task_assigned' THEN
  IF m->>'assigneeUserId' IS DISTINCT FROM actor::text THEN RETURN false; END IF;
  SELECT x.id INTO member FROM public.project_members x WHERE x.project_id=(m->>'projectId')::uuid AND x.user_id=actor
   AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
  RETURN member IS NOT NULL;
 ELSIF kind='approval_requested' THEN
  IF m->>'requiredUserId' IS NOT NULL THEN RETURN m->>'requiredUserId'=actor::text; END IF;
  -- NULL is the preparation stage only: it creates private metadata, never an
  -- alert or content admission. The consumer must supply its own signed fresh role.
  IF verified_role IS NOT NULL AND (CASE WHEN m->>'requiredRole' IN ('owner','admin')
    THEN verified_role NOT IN ('owner','admin') ELSE verified_role IS DISTINCT FROM m->>'requiredRole' END) THEN RETURN false; END IF;
  RETURN verified_role IS NULL OR (verified_role IN ('owner','admin')) OR m->>'channelId' IS NULL
   OR security.notification_channel_reachable((m->>'channelId')::uuid,actor,org,team);
 ELSIF kind='knowledge_published' THEN
  SELECT x.id INTO member FROM public.knowledge_space_members x WHERE x.space_id=(m->>'spaceId')::uuid AND x.user_id=actor
   AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
  IF member IS NOT NULL THEN RETURN true; END IF;
  IF m->>'ownerAgentId' IS NOT NULL THEN
   SELECT x.id,x.owner_user_id,x.parent_agent_id,x.visibility,x.system_managed INTO owner_agent FROM public.agents x
    WHERE x.id=(m->>'ownerAgentId')::uuid AND x.organization_id=org AND x.team_id=team
     AND x.isolation_state='active' AND x.deleted_at IS NULL FOR UPDATE;
   IF owner_agent.id IS NULL OR owner_agent.system_managed THEN RETURN false; END IF;
   IF owner_agent.owner_user_id=actor AND owner_agent.parent_agent_id IS NULL THEN RETURN true; END IF;
   IF owner_agent.visibility<>'team' THEN RETURN false; END IF;
   FOR member IN SELECT x.channel_id FROM public.agent_bindings x WHERE x.agent_id=owner_agent.id
    AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' ORDER BY x.id FOR SHARE LOOP
    IF security.notification_channel_reachable(member,actor,org,team) THEN RETURN true; END IF;
   END LOOP;
   RETURN false;
  END IF;
  IF m->>'spaceCreatedBy'=actor::text OR m->>'visibility'='organization' THEN RETURN true; END IF;
  IF m->>'visibility'<>'project' THEN RETURN false; END IF;
  SELECT x.id INTO member FROM public.project_members x WHERE x.project_id=(m->>'projectId')::uuid AND x.user_id=actor
   AND x.organization_id=org AND x.team_id=team AND x.isolation_state='active' FOR UPDATE;
  RETURN member IS NOT NULL;
 END IF;
 RETURN false;
END $audience$;
ALTER FUNCTION security.notification_parent_recipient(jsonb,uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_parent_recipient(jsonb,uuid,text) FROM PUBLIC;
