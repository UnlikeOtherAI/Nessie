-- A product queue row carries the original source, never a supplied grant or
-- the authority of whoever happens to consume it. Lifecycle is dispatch-only.
GRANT EXECUTE ON FUNCTION security.workflow_handoff_row_permitted(jsonb) TO nessie_auth_broker_owner;
GRANT EXECUTE ON FUNCTION security.source_authority_record(uuid,text) TO nessie_auth_broker_owner;
CREATE FUNCTION security.queue_source_binding_permitted(incoming jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE scope jsonb := security.verified_scope(); captured jsonb;
BEGIN
 IF scope IS NULL OR incoming->>'organization_id' IS DISTINCT FROM scope->>'organizationId'
  OR incoming->>'team_id' IS DISTINCT FROM scope->>'teamId' OR incoming->>'isolation_state'<>'active'
  OR incoming->>'data_kind'<>'TEAM_CONTENT_JOB' OR incoming->>'status'<>'pending'
  OR incoming->>'attempt'<>'0' OR incoming->>'claim_receipt_id' IS NOT NULL
  OR incoming->>'claim_fence' IS NOT NULL OR incoming->>'locked_until' IS NOT NULL
  OR incoming->>'source_authority_ref' IS NULL OR incoming->>'source_authority_fence' IS NULL THEN RETURN false; END IF;
 IF security.workflow_handoff_row_permitted(incoming) THEN
  RETURN security.source_authority_record((incoming->>'source_authority_ref')::uuid,
   incoming->>'source_authority_fence') IS NOT NULL;
 END IF;
 IF scope->>'scopeMode'='mechanical' THEN
  IF to_regprocedure('security.mechanical_queue_insert_permitted(jsonb)') IS NULL THEN RETURN false; END IF;
  IF NOT security.mechanical_queue_insert_permitted(incoming) THEN RETURN false; END IF;
 END IF;
 captured := security.capture_queue_source_authority();
 RETURN captured IS NOT NULL AND captured->>'id'=incoming->>'source_authority_ref'
  AND captured->>'fence'=incoming->>'source_authority_fence' AND captured->>'kind'=incoming->>'source_authority_kind'
  AND captured->>'authorizerUserId' IS NOT DISTINCT FROM incoming->>'authorizer_user_id';
EXCEPTION WHEN data_exception THEN RETURN false;
END $source$;
ALTER FUNCTION security.queue_source_binding_permitted(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.queue_source_binding_permitted(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.queue_source_binding_permitted(jsonb) TO nessie_dispatch_broker_owner;

CREATE FUNCTION security.guard_original_queue_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $guard$
DECLARE scope jsonb; before_row jsonb; after_row jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='INSERT' THEN
  IF NOT security.queue_source_binding_permitted(to_jsonb(NEW)) THEN
   RAISE EXCEPTION 'Original queue source required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Compiled queue retirement required' USING ERRCODE='42501'; END IF;
 before_row := to_jsonb(OLD); after_row := to_jsonb(NEW);
 IF before_row-ARRAY['status','attempt','locked_until','claim_receipt_id','claim_fence','error_message',
   'enqueued_at','idempotency_key','started_at','completed_at','max_attempts']::text[] IS DISTINCT FROM
  after_row-ARRAY['status','attempt','locked_until','claim_receipt_id','claim_fence','error_message',
   'enqueued_at','idempotency_key','started_at','completed_at','max_attempts']::text[] THEN
  RAISE EXCEPTION 'Queue payload and source are immutable' USING ERRCODE='42501'; END IF;
 IF pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
  IF NOT security.dispatch_queue_transition_permitted(before_row,after_row) THEN
   RAISE EXCEPTION 'Fixed queue transition required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 scope := security.verified_scope();
 IF scope IS NULL THEN RAISE EXCEPTION 'Original queue scope required' USING ERRCODE='42501'; END IF;
 IF scope->>'scopeMode'='mechanical' THEN
  IF NOT security.mechanical_update_permitted(TG_TABLE_NAME,before_row,after_row) THEN
   RAISE EXCEPTION 'Exact queue retirement required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 -- The document quiet-window consumer can release its own idempotency key.
 -- Producers may take a no-op conflict lock, but cannot mutate an earlier job.
 IF before_row=after_row THEN RETURN NEW; END IF;
 IF scope->>'authorityKind'='job_claim' AND scope->>'queueJobId'=OLD.id::text
  AND NEW.idempotency_key IS NULL AND before_row-'idempotency_key'=after_row-'idempotency_key' THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Queue lifecycle belongs to original dispatch' USING ERRCODE='42501';
END $guard$;
ALTER FUNCTION security.guard_original_queue_source() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.guard_original_queue_source() FROM PUBLIC;
CREATE TRIGGER isolation_044_original_queue_source BEFORE INSERT OR UPDATE OR DELETE ON public.queue_jobs
 FOR EACH ROW EXECUTE FUNCTION security.guard_original_queue_source();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('queue_source_binding_permitted','guard_original_queue_source');
UPDATE security.protected_catalogue c SET privilege_digest=encode(public.digest(
 COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND c.schema_name='security' AND c.object_kind='function' AND c.signature=p.proargtypes::text
 AND c.object_name=p.proname AND p.proname='workflow_handoff_row_permitted';
SELECT security.record_table_contracts('public',ARRAY['queue_jobs']);
UPDATE security.protected_catalogue r SET
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='source_authority_record'
  AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function'
  AND r.signature=p.proargtypes::text AND r.definition_digest=security.function_contract_digest(p.oid);
