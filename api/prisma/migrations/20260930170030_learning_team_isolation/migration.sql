-- Exact original Team/private-source learning, after the 140000 and 170000 producers.
ALTER TABLE public."learning_cohorts" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."learning_cohorts" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_cohorts',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_cohorts";
ALTER TABLE public."learning_cohorts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_cohorts" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_cohorts" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_cohorts" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."learning_cohorts" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_cohorts','table','LearningCohort','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_cohorts" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_cohorts" ON public."learning_cohorts"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."learning_evidence_streams" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN team_id uuid;
ALTER TABLE public."learning_evidence_streams" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_evidence_streams',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_evidence_streams";
ALTER TABLE public."learning_evidence_streams" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_evidence_streams" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_evidence_streams" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_evidence_streams" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."learning_evidence_streams" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_evidence_streams','table','LearningEvidenceStream','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_evidence_streams" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_evidence_streams" ON public."learning_evidence_streams"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."learning_evidence_events" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid, ADD COLUMN user_id uuid;
ALTER TABLE public."learning_evidence_events" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_evidence_events',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_evidence_events";
ALTER TABLE public."learning_evidence_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_evidence_events" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_evidence_events" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_evidence_events" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."learning_evidence_events" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_evidence_events','table','LearningEvidenceEvent','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_evidence_events" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_evidence_events" ON public."learning_evidence_events"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."learning_source_grants" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid, ADD COLUMN user_id uuid, ADD COLUMN agent_id uuid, ADD COLUMN original_authority_kind text, ADD COLUMN original_authority_ref uuid, ADD COLUMN original_authority_fence text, ADD COLUMN original_subject_version bigint, ADD COLUMN original_expires_at timestamptz;
ALTER TABLE public."learning_source_grants" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_source_grants',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_source_grants";
ALTER TABLE public."learning_source_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_source_grants" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_source_grants" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_source_grants" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT ON public."learning_source_grants" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_source_grants','table','LearningSourceGrant','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_source_grants" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_source_grants" ON public."learning_source_grants"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."learning_reviews" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid, ADD COLUMN user_id uuid;
ALTER TABLE public."learning_reviews" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_reviews',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_reviews";
ALTER TABLE public."learning_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_reviews" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_reviews" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_reviews" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."learning_reviews" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_reviews','table','LearningReview','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_reviews" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_reviews" ON public."learning_reviews"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."learning_run_memories" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN team_id uuid, ADD COLUMN user_id uuid, ADD COLUMN agent_id uuid;
ALTER TABLE public."learning_run_memories" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_run_memories',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_run_memories";
ALTER TABLE public."learning_run_memories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_run_memories" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_run_memories" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_run_memories" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."learning_run_memories" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_run_memories','table','LearningRunMemory','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_run_memories" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_run_memories" ON public."learning_run_memories"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."learning_evaluation_proofs" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN team_id uuid, ADD COLUMN user_id uuid;
ALTER TABLE public."learning_evaluation_proofs" ADD CONSTRAINT learning_original_owner_floor CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'learning_evaluation_proofs',jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public."learning_evaluation_proofs";
ALTER TABLE public."learning_evaluation_proofs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."learning_evaluation_proofs" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."learning_evaluation_proofs" OWNER TO nessie_data_owner;
REVOKE ALL ON public."learning_evaluation_proofs" FROM PUBLIC,nessie_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."learning_evaluation_proofs" TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','learning_evaluation_proofs','table','LearningEvaluationProof','T','organization_id','team_id');
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."learning_evaluation_proofs" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE INDEX "learning_owner_learning_evaluation_proofs" ON public."learning_evaluation_proofs"(organization_id,team_id) WHERE isolation_state='active';
DO $old_personal$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.learning_cohorts'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) LIKE '%team_id IS NULL%' LOOP
  EXECUTE format('ALTER TABLE public.learning_cohorts DROP CONSTRAINT %I',c.conname);
 END LOOP;
END $old_personal$;
ALTER TABLE public.learning_cohorts ADD CONSTRAINT learning_cohort_audience CHECK(isolation_state<>'active' OR (scope='personal' AND user_id IS NOT NULL OR scope='shared' AND user_id IS NULL));
ALTER TABLE public.learning_source_grants ADD CONSTRAINT learning_original_grant_floor CHECK(isolation_state<>'active' OR (user_id IS NOT NULL AND agent_id IS NOT NULL AND original_authority_kind IN ('human_session','job_claim') AND original_authority_ref IS NOT NULL AND original_authority_fence IS NOT NULL AND original_subject_version IS NOT NULL AND original_expires_at IS NOT NULL AND expires_at<=original_expires_at));
ALTER TABLE public.learning_evaluation_proofs RENAME COLUMN run_id TO fixture_run_id;
ALTER TABLE public.learning_evaluation_proofs RENAME COLUMN conversation_id TO fixture_conversation_id;
ALTER TABLE public.learning_evaluation_proofs RENAME COLUMN browser_session_id TO fixture_browser_session_id;
ALTER TABLE public.learning_evaluation_proofs ADD CONSTRAINT learning_fixture_audience CHECK(isolation_state<>'active' OR (scope='personal' AND user_id IS NOT NULL OR scope='shared' AND user_id IS NULL));
-- Only structural native references are admitted here; JSON never supplies ownership.
CREATE FUNCTION security.learning_parent_visible(kind text, target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $parents$
BEGIN
 CASE kind
 WHEN 'Agent' THEN RETURN EXISTS(SELECT 1 FROM public.agents WHERE id=target);
 WHEN 'Thread' THEN RETURN EXISTS(SELECT 1 FROM public.threads WHERE id=target);
 WHEN 'Run' THEN RETURN EXISTS(SELECT 1 FROM public.runs WHERE id=target);
 WHEN 'Task' THEN RETURN EXISTS(SELECT 1 FROM public.tasks WHERE id=target);
 WHEN 'message' THEN RETURN EXISTS(SELECT 1 FROM public.messages WHERE id=target);
 WHEN 'tool_call' THEN RETURN EXISTS(SELECT 1 FROM public.tool_calls WHERE id=target);
 WHEN 'run_event' THEN RETURN EXISTS(SELECT 1 FROM public.task_events WHERE id=target);
 WHEN 'knowledge_version' THEN RETURN EXISTS(SELECT 1 FROM public.knowledge_page_versions WHERE id=target);
 WHEN 'artifact' THEN RETURN EXISTS(SELECT 1 FROM public.learning_evaluation_proofs p
  WHERE p.id=target AND p.revoked_at IS NULL);
 ELSE RETURN false;
 END CASE;
END $parents$;
ALTER FUNCTION security.learning_parent_visible(text,uuid) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.learning_parent_visible(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_parent_visible(text,uuid) TO nessie_runtime;

CREATE FUNCTION security.learning_native_source_matches(kind text,target uuid,original_thread uuid,original_run uuid,original_task uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $source$
BEGIN
 CASE kind
 WHEN 'message' THEN RETURN EXISTS(SELECT 1 FROM public.messages m WHERE m.id=target AND m.thread_id=original_thread);
 WHEN 'tool_call' THEN RETURN EXISTS(SELECT 1 FROM public.tool_calls c JOIN public.runs p ON p.id=c.run_id
  WHERE c.id=target AND p.thread_id=original_thread AND (original_run IS NULL OR p.id=original_run));
 WHEN 'run_event' THEN RETURN EXISTS(SELECT 1 FROM public.task_events e JOIN public.tasks t ON t.id=e.task_id
  JOIN public.runs p ON p.id=t.run_id WHERE e.id=target AND p.thread_id=original_thread
   AND (original_run IS NULL OR p.id=original_run) AND (original_task IS NULL OR t.id=original_task));
 ELSE RETURN false;
 END CASE;
END $source$;
ALTER FUNCTION security.learning_native_source_matches(text,uuid,uuid,uuid,uuid) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.learning_native_source_matches(text,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_native_source_matches(text,uuid,uuid,uuid,uuid) TO nessie_runtime;

CREATE FUNCTION security.learning_row_visible(kind text,r jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $visible$
DECLARE s jsonb:=security.verified_scope(); parent record;
BEGIN
 IF s IS NULL OR s->>'principalKind'<>'user' OR r->>'isolation_state'<>'active'
  OR r->>'organization_id' IS DISTINCT FROM s->>'organizationId'
  OR r->>'team_id' IS DISTINCT FROM s->>'teamId'
  OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN RETURN false; END IF;
 IF kind='learning_cohorts' THEN
  IF NOT security.learning_parent_visible('Agent',(r->>'agent_id')::uuid) THEN RETURN false; END IF;
  IF r->>'scope'='personal' THEN RETURN r->>'user_id'=s->>'principalId'; END IF;
  RETURN r->>'scope'='shared' AND r->>'user_id' IS NULL AND EXISTS(
   SELECT 1 FROM public.agents a WHERE a.id=(r->>'agent_id')::uuid AND a.visibility='team'
    AND a.agent_kind<>'personal_assistant' AND a.system_slug IS NULL);
 END IF;
 IF kind='learning_evaluation_proofs' THEN
  RETURN (r->>'user_id' IS NULL OR r->>'user_id'=s->>'principalId')
   AND (r->>'scope'='personal' AND r->>'user_id'=s->>'principalId'
    OR r->>'scope'='shared' AND r->>'user_id' IS NULL AND EXISTS(
     SELECT 1 FROM public.agents a WHERE a.id=(r->>'agent_id')::uuid AND a.visibility='team'
      AND a.agent_kind<>'personal_assistant' AND a.system_slug IS NULL))
   AND security.learning_parent_visible('Agent',(r->>'agent_id')::uuid);
 END IF;
 IF r->>'user_id' IS DISTINCT FROM s->>'principalId' THEN RETURN false; END IF;
 IF kind='learning_evidence_streams' THEN
  RETURN security.learning_parent_visible('Agent',(r->>'agent_id')::uuid)
   AND security.learning_parent_visible('Thread',(r->>'thread_id')::uuid)
   AND EXISTS(SELECT 1 FROM public.learning_cohorts c WHERE c.id=(r->>'cohort_id')::uuid
    AND c.agent_id=(r->>'agent_id')::uuid AND (c.user_id IS NULL OR c.user_id=(r->>'user_id')::uuid));
 ELSIF kind IN ('learning_evidence_events','learning_reviews') THEN
  SELECT p.thread_id INTO parent FROM public.learning_evidence_streams p WHERE p.id=(r->>'stream_id')::uuid
   AND p.user_id=(r->>'user_id')::uuid;
  IF parent.thread_id IS NULL THEN RETURN false; END IF;
  IF kind='learning_reviews' THEN RETURN true; END IF;
  RETURN security.learning_parent_visible(r->>'source_kind',(r->>'source_id')::uuid)
   AND security.learning_native_source_matches(r->>'source_kind',(r->>'source_id')::uuid,parent.thread_id,
    (r->>'run_id')::uuid,(r->>'task_id')::uuid)
   AND (r->>'run_id' IS NULL OR security.learning_parent_visible('Run',(r->>'run_id')::uuid))
   AND (r->>'task_id' IS NULL OR security.learning_parent_visible('Task',(r->>'task_id')::uuid));
 ELSIF kind='learning_run_memories' THEN
  RETURN security.learning_parent_visible('Run',(r->>'run_id')::uuid)
   AND EXISTS(SELECT 1 FROM public.runs p WHERE p.id=(r->>'run_id')::uuid
    AND p.agent_id=(r->>'agent_id')::uuid AND (p.principal_user_id IS NULL OR p.principal_user_id=(r->>'user_id')::uuid));
 ELSIF kind='learning_source_grants' THEN
  RETURN security.learning_parent_visible('Agent',(r->>'agent_id')::uuid)
   AND r->>'original_authority_kind'=s->>'authorityKind'
   AND r->>'original_authority_ref'=s->>'authorityRef'
   AND r->>'original_authority_fence'=s->>'authorityFence'
   AND r->>'original_subject_version'=s->>'subjectVersion'
   AND (r->>'original_expires_at')::timestamptz>clock_timestamp();
 END IF;
 RETURN false;
END $visible$;
ALTER FUNCTION security.learning_row_visible(text,jsonb) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.learning_row_visible(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_row_visible(text,jsonb) TO nessie_runtime;

CREATE FUNCTION security.capture_learning_original() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb; r jsonb:=to_jsonb(NEW); p record; original jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 IF s->>'principalKind'<>'user' THEN RAISE EXCEPTION 'Original learning person required' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME IN ('learning_evidence_events','learning_reviews') THEN
  SELECT organization_id,team_id,user_id INTO p FROM public.learning_evidence_streams WHERE id=(r->>'stream_id')::uuid;
  IF p.user_id IS NULL OR p.user_id::text<>s->>'principalId' THEN
   RAISE EXCEPTION 'Original learning stream required' USING ERRCODE='23514'; END IF;
  original:=jsonb_build_object('user_id',p.user_id);
 ELSIF TG_TABLE_NAME='learning_run_memories' THEN
  SELECT agent_id,principal_user_id INTO p FROM public.runs WHERE id=(r->>'run_id')::uuid;
  IF p.agent_id IS NULL OR (p.principal_user_id IS NOT NULL AND p.principal_user_id::text<>s->>'principalId') THEN
   RAISE EXCEPTION 'Original learning run required' USING ERRCODE='23514'; END IF;
  original:=jsonb_build_object('user_id',s->>'principalId','agent_id',p.agent_id);
 ELSIF TG_TABLE_NAME='learning_source_grants' THEN
  IF s->>'authorityKind' NOT IN ('human_session','job_claim') THEN
   RAISE EXCEPTION 'Original interactive or configured learning required' USING ERRCODE='42501'; END IF;
  original:=jsonb_build_object('user_id',s->>'principalId','agent_id',r->'binding'->>'agentId',
   'original_authority_kind',s->>'authorityKind','original_authority_ref',s->>'authorityRef',
   'original_authority_fence',s->>'authorityFence','original_subject_version',s->>'subjectVersion',
   'original_expires_at',to_timestamp((s->>'expiresAt')::numeric/1000));
  IF r->'binding'->>'localOrganizationId' IS DISTINCT FROM s->>'organizationId'
   OR r->'binding'->>'localTeamId' IS DISTINCT FROM s->>'teamId'
   OR r->'binding'->>'organizationId' IS DISTINCT FROM s->>'externalOrganizationId'
   OR r->'binding'->>'teamId' IS DISTINCT FROM s->>'externalTeamId'
   OR r->'binding'->>'grantId' IS DISTINCT FROM r->>'id' THEN
   RAISE EXCEPTION 'Original learning binding required' USING ERRCODE='23514'; END IF;
  original:=original||jsonb_build_object('expires_at',LEAST((r->>'expires_at')::timestamptz,
   to_timestamp((s->>'expiresAt')::numeric/1000)));
 ELSE RETURN NEW;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(original) x WHERE x.key<>'expires_at' AND r->>x.key IS NOT NULL AND r->x.key<>x.value) THEN
  RAISE EXCEPTION 'Original learning metadata cannot be supplied differently' USING ERRCODE='23514'; END IF;
 NEW:=jsonb_populate_record(NEW,r||original);
 RETURN NEW;
END $capture$;
ALTER FUNCTION security.capture_learning_original() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.capture_learning_original() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_learning_original() TO nessie_runtime;

CREATE TRIGGER isolation_015_learning_original_capture BEFORE INSERT ON public."learning_evidence_events" FOR EACH ROW EXECUTE FUNCTION security.capture_learning_original();
CREATE TRIGGER isolation_015_learning_original_capture BEFORE INSERT ON public."learning_source_grants" FOR EACH ROW EXECUTE FUNCTION security.capture_learning_original();
CREATE TRIGGER isolation_015_learning_original_capture BEFORE INSERT ON public."learning_reviews" FOR EACH ROW EXECUTE FUNCTION security.capture_learning_original();
CREATE TRIGGER isolation_015_learning_original_capture BEFORE INSERT ON public."learning_run_memories" FOR EACH ROW EXECUTE FUNCTION security.capture_learning_original();
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_cohorts" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,scope,user_id,agent_id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_cohorts" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,scope,user_id,agent_id,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_cohorts" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_cohorts',to_jsonb("learning_cohorts")) AND security.scope_row_permitted('learning_cohorts',to_jsonb("learning_cohorts"),'select'));
CREATE POLICY learning_original_insert ON public."learning_cohorts" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_cohorts',to_jsonb("learning_cohorts")) AND security.scope_row_permitted('learning_cohorts',to_jsonb("learning_cohorts"),'insert'));
CREATE POLICY learning_original_update ON public."learning_cohorts" FOR UPDATE TO nessie_runtime USING(security.learning_row_visible('learning_cohorts',to_jsonb("learning_cohorts")) AND security.scope_row_permitted('learning_cohorts',to_jsonb("learning_cohorts"),'update')) WITH CHECK(security.learning_row_visible('learning_cohorts',to_jsonb("learning_cohorts")) AND security.scope_row_permitted('learning_cohorts',to_jsonb("learning_cohorts"),'update'));
CREATE POLICY learning_original_delete ON public."learning_cohorts" FOR DELETE TO nessie_runtime USING(security.learning_row_visible('learning_cohorts',to_jsonb("learning_cohorts")) AND security.scope_row_permitted('learning_cohorts',to_jsonb("learning_cohorts"),'delete'));
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_evidence_streams" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,cohort_id,user_id,agent_id,thread_id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_evidence_streams" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,cohort_id,user_id,agent_id,thread_id,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_evidence_streams" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_evidence_streams',to_jsonb("learning_evidence_streams")) AND security.scope_row_permitted('learning_evidence_streams',to_jsonb("learning_evidence_streams"),'select'));
CREATE POLICY learning_original_insert ON public."learning_evidence_streams" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_evidence_streams',to_jsonb("learning_evidence_streams")) AND security.scope_row_permitted('learning_evidence_streams',to_jsonb("learning_evidence_streams"),'insert'));
CREATE POLICY learning_original_update ON public."learning_evidence_streams" FOR UPDATE TO nessie_runtime USING(security.learning_row_visible('learning_evidence_streams',to_jsonb("learning_evidence_streams")) AND security.scope_row_permitted('learning_evidence_streams',to_jsonb("learning_evidence_streams"),'update')) WITH CHECK(security.learning_row_visible('learning_evidence_streams',to_jsonb("learning_evidence_streams")) AND security.scope_row_permitted('learning_evidence_streams',to_jsonb("learning_evidence_streams"),'update'));
CREATE POLICY learning_original_delete ON public."learning_evidence_streams" FOR DELETE TO nessie_runtime USING(security.learning_row_visible('learning_evidence_streams',to_jsonb("learning_evidence_streams")) AND security.scope_row_permitted('learning_evidence_streams',to_jsonb("learning_evidence_streams"),'delete'));
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_evidence_events" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,stream_id,user_id,sequence,event_key,source_kind,source_id,source_revision,source_root_id,source_epoch,source_anchor,actor_context,run_id,task_id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_evidence_events" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,stream_id,user_id,sequence,event_key,source_kind,source_id,source_revision,source_root_id,source_epoch,source_anchor,actor_context,run_id,task_id,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_evidence_events" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_evidence_events',to_jsonb("learning_evidence_events")) AND security.scope_row_permitted('learning_evidence_events',to_jsonb("learning_evidence_events"),'select'));
CREATE POLICY learning_original_insert ON public."learning_evidence_events" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_evidence_events',to_jsonb("learning_evidence_events")) AND security.scope_row_permitted('learning_evidence_events',to_jsonb("learning_evidence_events"),'insert'));
CREATE POLICY learning_original_update ON public."learning_evidence_events" FOR UPDATE TO nessie_runtime USING(security.learning_row_visible('learning_evidence_events',to_jsonb("learning_evidence_events")) AND security.scope_row_permitted('learning_evidence_events',to_jsonb("learning_evidence_events"),'update')) WITH CHECK(security.learning_row_visible('learning_evidence_events',to_jsonb("learning_evidence_events")) AND security.scope_row_permitted('learning_evidence_events',to_jsonb("learning_evidence_events"),'update'));
CREATE POLICY learning_original_delete ON public."learning_evidence_events" FOR DELETE TO nessie_runtime USING(security.learning_row_visible('learning_evidence_events',to_jsonb("learning_evidence_events")) AND security.scope_row_permitted('learning_evidence_events',to_jsonb("learning_evidence_events"),'delete'));
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_reviews" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,stream_id,user_id,after_sequence,through_sequence,manifest_hash,policy_version');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_reviews" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,stream_id,user_id,after_sequence,through_sequence,manifest_hash,policy_version,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_reviews" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_reviews',to_jsonb("learning_reviews")) AND security.scope_row_permitted('learning_reviews',to_jsonb("learning_reviews"),'select'));
CREATE POLICY learning_original_insert ON public."learning_reviews" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_reviews',to_jsonb("learning_reviews")) AND security.scope_row_permitted('learning_reviews',to_jsonb("learning_reviews"),'insert'));
CREATE POLICY learning_original_update ON public."learning_reviews" FOR UPDATE TO nessie_runtime USING(security.learning_row_visible('learning_reviews',to_jsonb("learning_reviews")) AND security.scope_row_permitted('learning_reviews',to_jsonb("learning_reviews"),'update')) WITH CHECK(security.learning_row_visible('learning_reviews',to_jsonb("learning_reviews")) AND security.scope_row_permitted('learning_reviews',to_jsonb("learning_reviews"),'update'));
CREATE POLICY learning_original_delete ON public."learning_reviews" FOR DELETE TO nessie_runtime USING(security.learning_row_visible('learning_reviews',to_jsonb("learning_reviews")) AND security.scope_row_permitted('learning_reviews',to_jsonb("learning_reviews"),'delete'));
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_run_memories" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,run_id,user_id,agent_id,revision_id,bundle_hash');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_run_memories" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,run_id,user_id,agent_id,revision_id,bundle_hash,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_run_memories" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_run_memories',to_jsonb("learning_run_memories")) AND security.scope_row_permitted('learning_run_memories',to_jsonb("learning_run_memories"),'select'));
CREATE POLICY learning_original_insert ON public."learning_run_memories" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_run_memories',to_jsonb("learning_run_memories")) AND security.scope_row_permitted('learning_run_memories',to_jsonb("learning_run_memories"),'insert'));
CREATE POLICY learning_original_update ON public."learning_run_memories" FOR UPDATE TO nessie_runtime USING(security.learning_row_visible('learning_run_memories',to_jsonb("learning_run_memories")) AND security.scope_row_permitted('learning_run_memories',to_jsonb("learning_run_memories"),'update')) WITH CHECK(security.learning_row_visible('learning_run_memories',to_jsonb("learning_run_memories")) AND security.scope_row_permitted('learning_run_memories',to_jsonb("learning_run_memories"),'update'));
CREATE POLICY learning_original_delete ON public."learning_run_memories" FOR DELETE TO nessie_runtime USING(security.learning_row_visible('learning_run_memories',to_jsonb("learning_run_memories")) AND security.scope_row_permitted('learning_run_memories',to_jsonb("learning_run_memories"),'delete'));
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_source_grants" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,user_id,agent_id,original_authority_kind,original_authority_ref,original_authority_fence,original_subject_version,original_expires_at,binding,actor_context,admission,request,expires_at');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_source_grants" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,user_id,agent_id,original_authority_kind,original_authority_ref,original_authority_fence,original_subject_version,original_expires_at,binding,actor_context,admission,request,expires_at,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_source_grants" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_source_grants',to_jsonb("learning_source_grants")) AND security.scope_row_permitted('learning_source_grants',to_jsonb("learning_source_grants"),'select'));
CREATE POLICY learning_original_insert ON public."learning_source_grants" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_source_grants',to_jsonb("learning_source_grants")) AND security.scope_row_permitted('learning_source_grants',to_jsonb("learning_source_grants"),'insert'));
CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public."learning_evaluation_proofs" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id,user_id,agent_id,scope,owner_hash,cohort_hash,body_hash,fixture_run_id,fixture_conversation_id,fixture_browser_session_id,verification,observation,observation_hash');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."learning_evaluation_proofs" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,user_id,agent_id,scope,owner_hash,cohort_hash,body_hash,fixture_run_id,fixture_conversation_id,fixture_browser_session_id,verification,observation,observation_hash,organization_id,team_id,isolation_state');
CREATE POLICY learning_original_select ON public."learning_evaluation_proofs" FOR SELECT TO nessie_runtime USING(security.learning_row_visible('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs")) AND security.scope_row_permitted('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs"),'select'));
CREATE POLICY learning_original_insert ON public."learning_evaluation_proofs" FOR INSERT TO nessie_runtime WITH CHECK(security.learning_row_visible('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs")) AND security.scope_row_permitted('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs"),'insert'));
CREATE POLICY learning_original_update ON public."learning_evaluation_proofs" FOR UPDATE TO nessie_runtime USING(security.learning_row_visible('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs")) AND security.scope_row_permitted('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs"),'update')) WITH CHECK(security.learning_row_visible('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs")) AND security.scope_row_permitted('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs"),'update'));
CREATE POLICY learning_original_delete ON public."learning_evaluation_proofs" FOR DELETE TO nessie_runtime USING(security.learning_row_visible('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs")) AND security.scope_row_permitted('learning_evaluation_proofs',to_jsonb("learning_evaluation_proofs"),'delete'));
ALTER TABLE public.learning_authority_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_authority_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.learning_authority_requests OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON public.learning_authority_requests FROM PUBLIC,nessie_runtime,nessie_auth_control;
CREATE POLICY learning_callback_replay ON public.learning_authority_requests TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class) VALUES('public','learning_authority_requests','table','LearningAuthorityRequest','I');
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_cohorts'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['organization_id','user_id','team_id','agent_id','scope']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_cohorts',c.conname);
 END LOOP;
END $old_key$;
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_evidence_events'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['event_key']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evidence_events',c.conname);
 END LOOP;
END $old_key$;
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_run_memories'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['run_id','revision_id']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_run_memories',c.conname);
 END LOOP;
END $old_key$;
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_evaluation_proofs'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['body_hash']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evaluation_proofs',c.conname);
 END LOOP;
END $old_key$;
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_evaluation_proofs'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['fixture_run_id']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evaluation_proofs',c.conname);
 END LOOP;
END $old_key$;
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_evaluation_proofs'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['fixture_conversation_id']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evaluation_proofs',c.conname);
 END LOOP;
END $old_key$;
DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.learning_evaluation_proofs'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY['fixture_browser_session_id']::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evaluation_proofs',c.conname);
 END LOOP;
END $old_key$;
CREATE UNIQUE INDEX "learning_cohort_original_key" ON public."learning_cohorts"("organization_id","team_id","user_id","agent_id","scope") NULLS NOT DISTINCT WHERE isolation_state='active';
CREATE UNIQUE INDEX "learning_event_original_owner_key" ON public."learning_evidence_events"("organization_id","team_id","user_id","event_key") WHERE isolation_state='active';
CREATE UNIQUE INDEX "learning_run_original_revision_key" ON public."learning_run_memories"("run_id","revision_id") WHERE isolation_state='active';
CREATE UNIQUE INDEX "learning_fixture_original_body_key" ON public."learning_evaluation_proofs"("organization_id","team_id","user_id","body_hash") NULLS NOT DISTINCT WHERE isolation_state='active';
CREATE UNIQUE INDEX "learning_fixture_original_run_key" ON public."learning_evaluation_proofs"("organization_id","team_id","user_id","fixture_run_id") NULLS NOT DISTINCT WHERE isolation_state='active';
CREATE UNIQUE INDEX "learning_fixture_original_conversation_key" ON public."learning_evaluation_proofs"("organization_id","team_id","user_id","fixture_conversation_id") NULLS NOT DISTINCT WHERE isolation_state='active';
CREATE UNIQUE INDEX "learning_fixture_original_browser_key" ON public."learning_evaluation_proofs"("organization_id","team_id","user_id","fixture_browser_session_id") NULLS NOT DISTINCT WHERE isolation_state='active';
DO $old_fk$ DECLARE c record; definition text; BEGIN
 FOR c IN SELECT oid,conname FROM pg_constraint WHERE conrelid='public.learning_evidence_streams'::regclass AND contype='f' LOOP
  definition:=pg_get_constraintdef(c.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evidence_streams',c.conname);
  definition:=regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition:=regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'learning_evidence_streams',c.conname,definition);
 END LOOP;
END $old_fk$;
DO $old_fk$ DECLARE c record; definition text; BEGIN
 FOR c IN SELECT oid,conname FROM pg_constraint WHERE conrelid='public.learning_evidence_events'::regclass AND contype='f' LOOP
  definition:=pg_get_constraintdef(c.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_evidence_events',c.conname);
  definition:=regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition:=regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'learning_evidence_events',c.conname,definition);
 END LOOP;
END $old_fk$;
DO $old_fk$ DECLARE c record; definition text; BEGIN
 FOR c IN SELECT oid,conname FROM pg_constraint WHERE conrelid='public.learning_reviews'::regclass AND contype='f' LOOP
  definition:=pg_get_constraintdef(c.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','learning_reviews',c.conname);
  definition:=regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition:=regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'learning_reviews',c.conname,definition);
 END LOOP;
END $old_fk$;
CREATE UNIQUE INDEX "learning_reference_learning_cohorts" ON public."learning_cohorts"("id","organization_id","team_id","isolation_state");
CREATE UNIQUE INDEX "learning_reference_learning_evidence_streams" ON public."learning_evidence_streams"("id","organization_id","team_id","isolation_state");
ALTER TABLE public."learning_cohorts" ADD CONSTRAINT "learning_fk_67a52fa0770b7e77c37c" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_streams" ADD CONSTRAINT "learning_fk_e21414cbd023b0ee429a" FOREIGN KEY("cohort_id","organization_id","team_id","isolation_state") REFERENCES public."learning_cohorts"(id,"organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_streams" ADD CONSTRAINT "learning_fk_eb5025b3589ffb82c648" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_streams" ADD CONSTRAINT "learning_fk_eaad28e501b1e1f38249" FOREIGN KEY("thread_id","organization_id","team_id","isolation_state") REFERENCES public."threads"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_events" ADD CONSTRAINT "learning_fk_942c64e6448b2143be29" FOREIGN KEY("stream_id","organization_id","team_id","isolation_state") REFERENCES public."learning_evidence_streams"(id,"organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_events" ADD CONSTRAINT "learning_fk_7adec68a73d0f07b4b46" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_events" ADD CONSTRAINT "learning_fk_0de42c148f35484e647b" FOREIGN KEY("task_id","organization_id","team_id","isolation_state") REFERENCES public."tasks"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_reviews" ADD CONSTRAINT "learning_fk_972736c27cabacbdf209" FOREIGN KEY("stream_id","organization_id","team_id","isolation_state") REFERENCES public."learning_evidence_streams"(id,"organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_source_grants" ADD CONSTRAINT "learning_fk_92b968eec603da3a2127" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_run_memories" ADD CONSTRAINT "learning_fk_d4ef70dd34722e8f356f" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."runs"(id,"organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_run_memories" ADD CONSTRAINT "learning_fk_99b0edc9a61d2a10a74a" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evaluation_proofs" ADD CONSTRAINT "learning_fk_4ff0bf5e8e6161395e91" FOREIGN KEY("agent_id","organization_id","team_id","isolation_state") REFERENCES public."agents"(id,"organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_cohorts" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_streams" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evidence_events" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_source_grants" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_reviews" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_run_memories" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."learning_evaluation_proofs" ADD CONSTRAINT learning_real_team FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('learning_parent_visible','learning_native_source_matches','learning_row_visible','capture_learning_original');
SELECT security.record_table_contracts('public',ARRAY['agents','learning_authority_requests','learning_cohorts','learning_evaluation_proofs','learning_evidence_events','learning_evidence_streams','learning_reviews','learning_run_memories','learning_source_grants','runs','tasks','threads']);
