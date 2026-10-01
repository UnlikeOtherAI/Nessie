-- Fixed parent metadata only. Actual tuple mutation advances the revision in the same transaction.
CREATE TABLE security.notification_parent_revisions (
 root_kind text NOT NULL,root_id uuid NOT NULL,organization_id uuid,team_id uuid,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),backend_pid integer,full_xid text,original_scope jsonb,
 publication boolean NOT NULL DEFAULT false,
 mutation text NOT NULL CHECK(mutation IN ('historical','INSERT','UPDATE','DELETE')),
 PRIMARY KEY(root_kind,root_id),CHECK(root_kind IN ('Message','Task','TaskEvent','ApprovalRequest','KnowledgePage','KnowledgePageVersion'))
);
ALTER TABLE security.notification_parent_revisions OWNER TO nessie_data_owner;
ALTER TABLE security.notification_parent_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_parent_revisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_parent_revisions FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_parent_revisions','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_parent_revisions TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_parent_revisions TO nessie_notification_commit_owner USING(true) WITH CHECK(true);


CREATE FUNCTION security.capture_notification_parent_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE kind text;org uuid;team uuid;target uuid;s jsonb;published boolean:=false;
BEGIN
 kind:=CASE TG_TABLE_NAME WHEN 'messages' THEN 'Message' WHEN 'tasks' THEN 'Task'
  WHEN 'task_events' THEN 'TaskEvent' WHEN 'approval_requests' THEN 'ApprovalRequest'
  WHEN 'knowledge_pages' THEN 'KnowledgePage' WHEN 'knowledge_page_versions' THEN 'KnowledgePageVersion' END;
 IF TG_TABLE_SCHEMA<>'public' OR kind IS NULL THEN
  RAISE EXCEPTION 'Original notification parent ingress refused' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN org:=OLD.organization_id;team:=OLD.team_id;target:=OLD.id;
 ELSE org:=NEW.organization_id;team:=NEW.team_id;target:=NEW.id;END IF;
 s:=security.verified_scope();
 IF kind='KnowledgePage' AND TG_OP<>'DELETE' THEN
  published:=NEW.status='published' AND NEW.published_version_id IS NOT NULL;
  IF TG_OP='UPDATE' THEN published:=published AND (OLD.status IS DISTINCT FROM NEW.status
   OR OLD.published_version_id IS DISTINCT FROM NEW.published_version_id);END IF;
 END IF;
 IF s IS NOT NULL AND (s->>'principalKind' IS DISTINCT FROM 'user'
  OR s->>'organizationId' IS DISTINCT FROM org::text OR s->>'teamId' IS DISTINCT FROM team::text) THEN s:=NULL;END IF;
 INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,revision,
  backend_pid,full_xid,original_scope,mutation,publication)
 VALUES(kind,target,org,team,gen_random_uuid(),pg_backend_pid(),pg_current_xact_id()::text,s,TG_OP,published)
 ON CONFLICT(root_kind,root_id) DO UPDATE SET revision=EXCLUDED.revision,backend_pid=EXCLUDED.backend_pid,
  full_xid=EXCLUDED.full_xid,original_scope=EXCLUDED.original_scope,
  mutation=CASE WHEN EXCLUDED.mutation='UPDATE' AND notification_parent_revisions.mutation='INSERT'
   AND notification_parent_revisions.backend_pid=EXCLUDED.backend_pid
   AND notification_parent_revisions.full_xid=EXCLUDED.full_xid
   AND notification_parent_revisions.original_scope=EXCLUDED.original_scope THEN 'INSERT' ELSE EXCLUDED.mutation END,
  organization_id=EXCLUDED.organization_id,team_id=EXCLUDED.team_id,
  publication=EXCLUDED.publication OR (EXCLUDED.mutation='UPDATE' AND notification_parent_revisions.publication
   AND notification_parent_revisions.backend_pid=EXCLUDED.backend_pid
   AND notification_parent_revisions.full_xid=EXCLUDED.full_xid
   AND notification_parent_revisions.original_scope=EXCLUDED.original_scope);
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $capture$;
ALTER FUNCTION security.capture_notification_parent_revision() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.capture_notification_parent_revision() FROM PUBLIC;

CREATE FUNCTION security.notification_parent_revision(kind text,target uuid,org uuid,team uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $revision$
 SELECT r.revision FROM security.notification_parent_revisions r WHERE r.root_kind=kind AND r.root_id=target
  AND r.organization_id=org AND r.team_id=team AND r.mutation<>'DELETE'
$revision$;
ALTER FUNCTION security.notification_parent_revision(text,uuid,uuid,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_parent_revision(text,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.notification_parent_written_here(m jsonb,c jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $written$
DECLARE kind text; r security.notification_parent_revisions;event security.notification_parent_revisions;
BEGIN
 kind:=CASE m->>'kind' WHEN 'mention' THEN 'Message' WHEN 'announcement' THEN 'Message'
  WHEN 'task_assigned' THEN 'Task' WHEN 'approval_requested' THEN 'ApprovalRequest'
  WHEN 'knowledge_published' THEN 'KnowledgePage' END;
 SELECT x.* INTO r FROM security.notification_parent_revisions x WHERE x.root_kind=kind
  AND x.root_id=(m->>'parentId')::uuid AND x.organization_id=(c->>'organizationId')::uuid
  AND x.team_id=(c->>'teamId')::uuid AND x.revision::text=m->>'epoch' FOR SHARE;
 IF r.root_id IS NULL OR r.backend_pid<>pg_backend_pid() OR r.full_xid<>pg_current_xact_id()::text
  OR r.mutation NOT IN ('INSERT','UPDATE') OR r.original_scope IS NULL
  OR r.original_scope->>'principalKind'<>'user' OR r.original_scope->>'principalId' IS DISTINCT FROM c->>'principalId'
  OR r.original_scope->>'authorityRef' IS DISTINCT FROM c->>'authorityRef'
  OR r.original_scope->>'authorityFence' IS DISTINCT FROM c->>'authorityFence'
  OR r.original_scope->>'subjectVersion' IS DISTINCT FROM c->>'subjectVersion'
  OR r.original_scope->>'authorityKind' IS DISTINCT FROM (CASE c->>'kind'
   WHEN 'interactive_session' THEN 'human_session' WHEN 'job_receipt' THEN 'job_claim'
   WHEN 'sweep_receipt' THEN 'sweep_claim' ELSE c->>'issuerId' END) THEN RETURN false;END IF;
 IF kind='ApprovalRequest' AND r.mutation<>'INSERT' THEN RETURN false;END IF;
 IF kind='Message' AND r.mutation<>'INSERT' THEN RETURN false;END IF;
 IF kind='KnowledgePage' AND NOT r.publication THEN RETURN false;END IF;
 IF kind='Message' AND c->>'kind'='interactive_session'
  AND m->>'actorUserId' IS DISTINCT FROM c->>'principalId' THEN RETURN false;END IF;
 IF kind='Task' THEN
  SELECT x.* INTO event FROM security.notification_parent_revisions x WHERE x.root_kind='TaskEvent'
   AND x.root_id=(m->>'eventId')::uuid AND x.organization_id=r.organization_id AND x.team_id=r.team_id
   AND x.backend_pid=r.backend_pid AND x.full_xid=r.full_xid AND x.mutation='INSERT'
   AND x.original_scope=r.original_scope AND x.revision::text=m->>'eventEpoch' FOR SHARE;
  IF event.root_id IS NULL THEN RETURN false;END IF;
 END IF;
 RETURN true;
END $written$;
ALTER FUNCTION security.notification_parent_written_here(jsonb,jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_parent_written_here(jsonb,jsonb) FROM PUBLIC;
LOCK TABLE public.messages,public.tasks,public.task_events,public.approval_requests,public.knowledge_pages,public.knowledge_page_versions IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT 'Message',id,organization_id,team_id,'historical' FROM public.messages;
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.messages
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();
INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT 'Task',id,organization_id,team_id,'historical' FROM public.tasks;
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.tasks
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();
INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT 'TaskEvent',id,organization_id,team_id,'historical' FROM public.task_events;
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.task_events
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();
INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT 'ApprovalRequest',id,organization_id,team_id,'historical' FROM public.approval_requests;
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.approval_requests
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();
INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT 'KnowledgePage',id,organization_id,team_id,'historical' FROM public.knowledge_pages;
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.knowledge_pages
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();
INSERT INTO security.notification_parent_revisions(root_kind,root_id,organization_id,team_id,mutation)
 SELECT 'KnowledgePageVersion',id,organization_id,team_id,'historical' FROM public.knowledge_page_versions;
CREATE TRIGGER original_notification_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.knowledge_page_versions
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_parent_revision();

GRANT SELECT(agent_id,channel_id,id,isolation_state,organization_id,team_id),UPDATE(id) ON public.agent_bindings TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.agent_bindings FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.agent_bindings FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(deleted_at,id,isolation_state,organization_id,owner_user_id,parent_agent_id,system_managed,team_id,visibility),UPDATE(id) ON public.agents TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.agents FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.agents FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(agent_access_credential_id,agent_id,channel_id,expires_at,id,isolation_state,organization_id,project_id,required_approver_role,required_approver_user_id,run_id,status,task_id,team_id,updated_at),UPDATE(id) ON public.approval_requests TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.approval_requests FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.approval_requests FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(channel_id,id,isolation_state,organization_id,team_id,user_id),UPDATE(id) ON public.channel_members TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.channel_members FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.channel_members FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(deleted_at,id,isolation_state,organization_id,project_id,system_channel_type,team_id,type,visibility),UPDATE(id) ON public.channels TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.channels FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.channels FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,scope_id,scope_type,team_id,version_id),UPDATE(id) ON public.knowledge_page_version_basis_scopes TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.knowledge_page_version_basis_scopes FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.knowledge_page_version_basis_scopes FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_author_user_id,source_channel_id,team_id,version_id),UPDATE(id) ON public.knowledge_page_version_disclosure_sources TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.knowledge_page_version_disclosure_sources FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.knowledge_page_version_disclosure_sources FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(created_at,id,isolation_state,organization_id,page_id,team_id,version_number),UPDATE(id) ON public.knowledge_page_versions TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.knowledge_page_versions FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.knowledge_page_versions FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(deleted_at,id,isolation_state,organization_id,project_id,published_version_id,revision,space_id,status,team_id,updated_at),UPDATE(id) ON public.knowledge_pages TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.knowledge_pages FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.knowledge_pages FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,space_id,team_id,user_id),UPDATE(id) ON public.knowledge_space_members TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.knowledge_space_members FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.knowledge_space_members FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(created_by,deleted_at,id,isolation_state,organization_id,owner_agent_id,project_id,team_id,updated_at,visibility),UPDATE(id) ON public.knowledge_spaces TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.knowledge_spaces FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.knowledge_spaces FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,message_id,organization_id,scope_id,scope_type,team_id),UPDATE(id) ON public.message_basis_scopes TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.message_basis_scopes FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.message_basis_scopes FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,message_id,organization_id,source_author_user_id,source_channel_id,team_id),UPDATE(id) ON public.message_disclosure_sources TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.message_disclosure_sources FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.message_disclosure_sources FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(agent_id,created_at,deleted_at,edited_at,id,is_announcement,isolation_state,on_behalf_of_user_id,organization_id,root_message_id,team_id,thread_id,user_id),UPDATE(id) ON public.messages TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.messages FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.messages FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,project_id,team_id,user_id),UPDATE(id) ON public.project_members TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.project_members FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.project_members FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(deleted_at,id,isolation_state,organization_id,team_id,visibility),UPDATE(id) ON public.projects TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.projects FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.projects FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(created_at,event_type,id,isolation_state,organization_id,payload,task_id,team_id),UPDATE(id) ON public.task_events TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.task_events FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.task_events FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(archived_at,assignee_user_id,id,isolation_state,organization_id,project_id,status,team_id,updated_at),UPDATE(id) ON public.tasks TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.tasks FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.tasks FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(channel_id,id,isolation_state,organization_id,team_id),UPDATE(id) ON public.threads TO nessie_notification_commit_owner;
CREATE POLICY original_intent_metadata ON public.threads FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY original_intent_lock ON public.threads FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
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
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('capture_notification_parent_revision','notification_agent_reachable','notification_channel_reachable','notification_disclosure_metadata','notification_disclosure_reachable','notification_parent_input','notification_parent_metadata','notification_parent_recipient','notification_parent_revision','notification_parent_written_here') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['agent_bindings','agents','approval_requests','channel_members','channels','knowledge_page_version_basis_scopes','knowledge_page_version_disclosure_sources','knowledge_page_versions','knowledge_pages','knowledge_space_members','knowledge_spaces','message_basis_scopes','message_disclosure_sources','messages','project_members','projects','task_events','tasks','threads']);
SELECT security.record_table_contracts('security',ARRAY['notification_parent_revisions']);
