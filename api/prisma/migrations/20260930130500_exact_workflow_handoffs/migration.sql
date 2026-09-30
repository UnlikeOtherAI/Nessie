-- A mechanical expiry may schedule exactly one continuation under the original
-- immutable human snapshot. The caller cannot supply an actor, grant or payload.
CREATE TABLE security.workflow_handoff_permits (
 job_id uuid PRIMARY KEY,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 receipt_id uuid NOT NULL,receipt_fence text NOT NULL,source_authority_ref uuid NOT NULL,
 source_authority_fence text NOT NULL,authorizer_user_id uuid NOT NULL,payload_digest text NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE security.workflow_handoff_permits OWNER TO nessie_data_owner;
ALTER TABLE security.workflow_handoff_permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.workflow_handoff_permits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.workflow_handoff_permits FROM PUBLIC;
GRANT SELECT,INSERT,DELETE ON security.workflow_handoff_permits TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_handoff ON security.workflow_handoff_permits TO nessie_dispatch_broker_owner
 USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','workflow_handoff_permits','table','PRIVATE_AUTHORITY');

GRANT SELECT(id,organization_id,team_id,isolation_state,status,workflow_run_id,workflow_step_run_id,
 source_authority_ref,source_authority_fence) ON public.execution_environment_instances TO nessie_dispatch_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,status,source_authority_ref,source_authority_fence)
 ON public.workflow_runs TO nessie_dispatch_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,revision,status) ON public.calls TO nessie_dispatch_broker_owner;
GRANT SELECT(id,call_id,user_id,organization_id,team_id,isolation_state)
 ON public.call_invites TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_call_cancel_metadata ON public.call_invites FOR SELECT TO nessie_dispatch_broker_owner
 USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);

CREATE FUNCTION security.workflow_handoff_row_permitted(incoming jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
DECLARE scope jsonb := security.verified_scope(); permit security.workflow_handoff_permits;
BEGIN
 IF scope IS NULL OR scope->>'scopeMode'<>'mechanical' OR scope->>'principalKind'<>'service'
  OR scope->>'authorityKind'<>'sweep_claim' OR scope->>'sweepKind'<>'execution_lease_expire'
  OR incoming->>'topic'<>'workflow.environment.finish' OR incoming->>'data_kind'<>'TEAM_CONTENT_JOB'
  OR incoming->>'isolation_state'<>'active' OR incoming->>'status'<>'pending'
  OR incoming->>'attempt'<>'0' OR incoming->>'max_attempts'<>'3' THEN RETURN false; END IF;
 SELECT * INTO permit FROM security.workflow_handoff_permits p WHERE p.job_id=(incoming->>'id')::uuid
  AND p.organization_id::text=scope->>'organizationId' AND p.team_id::text=scope->>'teamId'
  AND p.receipt_id::text=scope->>'authorityRef' AND p.receipt_fence=scope->>'authorityFence'
  AND p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
  AND p.organization_id::text=incoming->>'organization_id' AND p.team_id::text=incoming->>'team_id'
  AND p.source_authority_ref::text=incoming->>'source_authority_ref'
  AND p.source_authority_fence=incoming->>'source_authority_fence'
  AND p.authorizer_user_id::text=incoming->>'authorizer_user_id'
  AND p.payload_digest=encode(public.digest((incoming->'payload')::text,'sha256'),'hex');
 RETURN permit.job_id IS NOT NULL;
EXCEPTION WHEN data_exception THEN RETURN false;
END $permit$;
GRANT INSERT(id,organization_id,team_id,isolation_state,data_kind,topic,payload,status,attempt,max_attempts,
 enqueued_at,idempotency_key,authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence)
 ON public.queue_jobs TO nessie_dispatch_broker_owner;
GRANT SELECT(idempotency_key) ON public.queue_jobs TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_workflow_handoff ON public.queue_jobs FOR INSERT TO nessie_dispatch_broker_owner
 WITH CHECK(security.workflow_handoff_row_permitted(to_jsonb(queue_jobs)));

CREATE FUNCTION security.enqueue_workflow_continuation_for_admitted_target(instance_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $handoff$
DECLARE scope jsonb := security.require_team_scope(); target security.sweep_target_refs;
 receipt security.sweep_claim_receipts; instance record; workflow record; source jsonb;
 new_job_id uuid := gen_random_uuid(); payload jsonb; inserted integer;
BEGIN
 IF NOT pg_has_role(session_user,'nessie_runtime','MEMBER') OR scope->>'principalKind'<>'service'
  OR scope->>'scopeMode'<>'mechanical' OR scope->>'authorityKind'<>'sweep_claim'
  OR scope->>'sweepKind'<>'execution_lease_expire' THEN
  RAISE EXCEPTION 'Original expiry target required' USING ERRCODE='42501'; END IF;
 target := security.mechanical_scope_target();
 IF target.id IS NULL OR target.metadata->>'instance_id' IS DISTINCT FROM instance_id::text
  OR target.metadata->>'status'<>'expired' THEN
  RAISE EXCEPTION 'Exact terminal lease required' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM security.sweep_claim_receipts c WHERE c.id=(scope->>'authorityRef')::uuid
  AND c.fence=scope->>'authorityFence' AND c.target_id=target.id AND c.settled_at IS NULL
  AND c.effect_backend_pid=pg_backend_pid() AND c.effect_full_xid=pg_current_xact_id()::text
  AND c.target_revision=target.revision FOR UPDATE;
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'Winning terminal transaction required' USING ERRCODE='42501'; END IF;
 SELECT id,organization_id,team_id,status,workflow_run_id,workflow_step_run_id,source_authority_ref,
  source_authority_fence INTO instance FROM public.execution_environment_instances i
  WHERE i.id=instance_id AND i.organization_id=target.organization_id AND i.team_id=target.team_id
   AND i.isolation_state='active' AND i.status='failed';
 IF instance.id IS NULL OR instance.workflow_run_id IS NULL OR instance.workflow_step_run_id IS NULL
  OR instance.source_authority_ref IS NULL OR instance.source_authority_fence IS NULL THEN RETURN false; END IF;
 SELECT id,source_authority_ref,source_authority_fence INTO workflow FROM public.workflow_runs w
  WHERE w.id=instance.workflow_run_id AND w.organization_id=target.organization_id AND w.team_id=target.team_id
   AND w.isolation_state='active' AND w.status IN ('pending','running')
   AND w.source_authority_ref=instance.source_authority_ref AND w.source_authority_fence=instance.source_authority_fence;
 IF workflow.id IS NULL THEN RETURN false; END IF;
 source := security.source_authority_record(instance.source_authority_ref,instance.source_authority_fence);
 IF source IS NULL OR source->>'principalKind'<>'user' OR source->>'sourceMode' NOT IN ('interactive','configured')
  OR source->>'organizationId'<>target.organization_id::text OR source->>'teamId'<>target.team_id::text
  OR source->>'authorizerUserId' IS NULL THEN RETURN false; END IF;
 payload := jsonb_build_object('instanceId',instance.id);
 INSERT INTO security.workflow_handoff_permits(job_id,organization_id,team_id,receipt_id,receipt_fence,
  source_authority_ref,source_authority_fence,authorizer_user_id,payload_digest,backend_pid,full_xid)
 VALUES(new_job_id,target.organization_id,target.team_id,receipt.id,receipt.fence,instance.source_authority_ref,
  instance.source_authority_fence,(source->>'authorizerUserId')::uuid,
  encode(public.digest(payload::text,'sha256'),'hex'),pg_backend_pid(),pg_current_xact_id()::text);
 INSERT INTO public.queue_jobs(id,organization_id,team_id,isolation_state,data_kind,topic,payload,status,
  attempt,max_attempts,enqueued_at,idempotency_key,authorizer_user_id,source_authority_kind,
  source_authority_ref,source_authority_fence)
 VALUES(new_job_id,target.organization_id,target.team_id,'active','TEAM_CONTENT_JOB','workflow.environment.finish',payload,
  'pending',0,3,statement_timestamp(),'workflow-environment-finish:'||instance.id::text||':'||instance.workflow_step_run_id::text,
  (source->>'authorizerUserId')::uuid,source->>'sourceKind',instance.source_authority_ref,instance.source_authority_fence)
 ON CONFLICT(organization_id,team_id,topic,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 DELETE FROM security.workflow_handoff_permits p WHERE p.job_id=new_job_id;
 RETURN inserted=1;
END $handoff$;

CREATE FUNCTION security.assert_admitted_call_cancellation_target(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $call$
DECLARE scope jsonb := security.require_team_scope(); target security.sweep_target_refs;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['callId','userId','revision']);
 IF NOT pg_has_role(session_user,'nessie_runtime','MEMBER') OR scope->>'authorityKind' NOT IN ('job_claim','sweep_claim')
  OR (input->>'revision')::bigint<0 THEN RETURN false; END IF;
 IF scope->>'authorityKind'='sweep_claim' THEN
  IF scope->>'scopeMode'<>'mechanical' OR scope->>'sweepKind'<>'active_call_expiry' THEN RETURN false; END IF;
  target := security.mechanical_scope_target();
  IF target.id IS NULL OR target.metadata->>'id' IS DISTINCT FROM input->>'callId' THEN RETURN false; END IF;
 ELSE
  IF to_regprocedure('security.queue_payload_target_permitted(uuid,text,jsonb)') IS NULL THEN RETURN false; END IF;
  IF NOT security.queue_payload_target_permitted((scope->>'queueJobId')::uuid,'call.ring-cancel',input-'revision')
   THEN RETURN false; END IF;
 END IF;
 RETURN EXISTS(SELECT 1 FROM public.calls c JOIN public.call_invites i ON i.call_id=c.id
  AND i.organization_id=c.organization_id AND i.team_id=c.team_id AND i.isolation_state='active'
  WHERE c.id=(input->>'callId')::uuid AND c.organization_id=(scope->>'organizationId')::uuid
   AND c.team_id=(scope->>'teamId')::uuid AND c.isolation_state='active'
   AND c.revision=(input->>'revision')::bigint AND c.status NOT IN ('ringing','active')
   AND i.user_id=(input->>'userId')::uuid);
EXCEPTION WHEN data_exception THEN RETURN false;
END $call$;

DO $closure$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN ('workflow_handoff_row_permitted',
   'enqueue_workflow_continuation_for_admitted_target','assert_admitted_call_cancellation_target') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.signature);
  IF f.proname IN ('enqueue_workflow_continuation_for_admitted_target','assert_admitted_call_cancellation_target') THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',f.signature);
  END IF;
 END LOOP;
END $closure$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('workflow_handoff_row_permitted','enqueue_workflow_continuation_for_admitted_target','assert_admitted_call_cancellation_target');
SELECT security.record_table_contracts('security',ARRAY['workflow_handoff_permits']);
SELECT security.record_table_contracts('public',ARRAY['execution_environment_instances','workflow_runs',
 'calls','call_invites','queue_jobs']);
