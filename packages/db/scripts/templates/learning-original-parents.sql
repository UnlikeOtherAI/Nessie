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
