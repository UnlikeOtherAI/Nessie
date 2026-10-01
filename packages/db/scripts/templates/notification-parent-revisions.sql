-- Fixed parent metadata only. Actual tuple mutation advances the revision in the same transaction.
CREATE TABLE security.notification_parent_revisions (
 root_kind text NOT NULL,root_id uuid NOT NULL,organization_id uuid,team_id uuid,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),backend_pid integer,full_xid text,original_scope jsonb,
 publication boolean NOT NULL DEFAULT false,
 mutation text NOT NULL CHECK(mutation IN ('historical','INSERT','UPDATE','DELETE')),
 PRIMARY KEY(root_kind,root_id),CHECK(root_kind IN ('Message','Task','TaskEvent','ApprovalRequest','KnowledgePage','KnowledgePageVersion'))
);
-- @PARENT_REVISION_TABLE@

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
-- @PARENT_REVISION_INGRESS@
