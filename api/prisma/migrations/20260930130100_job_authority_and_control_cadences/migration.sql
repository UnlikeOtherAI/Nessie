-- Receipt resolution is private to AUTH. Admission and scope checks stay separate.
CREATE FUNCTION security.job_bound_receipt(fields jsonb) RETURNS security.job_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $bound$
DECLARE receipt security.job_claim_receipts;
BEGIN
  IF fields->>12<>'job_claim' THEN RETURN NULL; END IF;
  SELECT c.* INTO receipt FROM security.job_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
    JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
    JOIN public.queue_jobs q ON q.id=c.queue_job_id
    WHERE c.id=(fields->>13)::uuid AND c.fence=fields->>14 AND c.organization_id=(fields->>7)::uuid
      AND c.team_id=(fields->>8)::uuid AND c.principal_kind=fields->>9 AND c.principal_id=fields->>10
      AND c.subject_version::text=fields->>11 AND c.settled_at IS NULL AND b.revoked_at IS NULL
      AND b.expires_at>statement_timestamp() AND c.lease_expires_at>statement_timestamp()
      AND c.admission_expires_at>statement_timestamp() AND c.admission_digest=c.nonce_digest
      AND (fields->>18)::bigint<=floor(extract(epoch FROM c.admission_expires_at)*1000)::bigint
      AND q.isolation_state='active' AND q.data_kind='TEAM_CONTENT_JOB' AND q.organization_id=c.organization_id
      AND q.team_id=c.team_id AND q.status='processing' AND q.attempt=c.attempt AND q.claim_receipt_id=c.id
      AND q.claim_fence=c.fence AND q.locked_until=c.lease_expires_at
      AND q.source_authority_ref=c.source_authority_ref AND q.source_authority_fence=c.source_authority_fence
      AND q.source_authority_kind=c.source_authority_kind
      AND security.source_authority_active(c.source_authority_ref,c.source_authority_fence,c.organization_id,c.team_id,
        c.principal_kind,c.principal_id,c.subject_version::text);
  RETURN receipt;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $bound$;

CREATE FUNCTION security.job_authority_active(fields jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
 SELECT (security.job_bound_receipt(fields)).id IS NOT NULL
$active$;
CREATE FUNCTION security.job_scope_metadata(fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE receipt security.job_claim_receipts := security.job_bound_receipt(fields); source jsonb;
BEGIN
  IF receipt.id IS NULL THEN RETURN NULL; END IF;
  source := security.source_authority_record(receipt.source_authority_ref,receipt.source_authority_fence);
  IF source IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('queueJobId',receipt.queue_job_id,'workerBootId',receipt.worker_boot_id,
    'claimAttempt',receipt.attempt,'leaseExpiresAt',floor(extract(epoch FROM receipt.lease_expires_at)*1000)::bigint,
    'sourceAuthorityKind',receipt.source_authority_kind,'sourceAuthorityRef',receipt.source_authority_ref,
    'sourceAuthorityFence',receipt.source_authority_fence,'scopeMode',source->>'sourceMode',
    'authorizerUserId',source->>'authorizerUserId','sourceKind',source->>'sourceKind','sourceRef',source->>'sourceRef',
    'sourceGeneration',source->>'sourceGeneration');
END $metadata$;

CREATE FUNCTION security.resolve_claim_authority(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $resolve$
DECLARE receipt security.job_claim_receipts; source jsonb; control jsonb := security.current_control(); expiry timestamptz;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']);
  IF control IS NULL OR control->>'kind'<>'credential_bearer' OR control->>'issuerId'<>'dispatch'
    OR control->>'operation'<>'auth_resolve_job_authority'
    OR control->>'evidenceDigest'<>encode(public.digest(input->>'nonce','sha256'),'hex') THEN
    RAISE EXCEPTION 'Original receipt authority refused' USING ERRCODE='42501'; END IF;
  IF input->>'kind'='sweep' THEN
    IF to_regprocedure('security.resolve_sweep_authority(jsonb)') IS NULL THEN RETURN NULL; END IF;
    RETURN security.resolve_sweep_authority(input);
  END IF;
  receipt := security.dispatch_job_proof(input);
  source := security.source_authority_record(receipt.source_authority_ref,receipt.source_authority_fence);
  IF source IS NULL OR source->>'organizationId'<>receipt.organization_id::text OR source->>'teamId'<>receipt.team_id::text
    OR source->>'principalKind'<>receipt.principal_kind OR source->>'principalId'<>receipt.principal_id
    OR source->>'subjectVersion'<>receipt.subject_version::text THEN RETURN NULL; END IF;
  expiry := LEAST(receipt.lease_expires_at,statement_timestamp()+interval '30 seconds',
    (SELECT b.expires_at FROM security.worker_boot_receipts b WHERE b.id=receipt.worker_boot_id),
    to_timestamp((source->>'expiresAt')::numeric/1000));
  RETURN (source-ARRAY['sourceKind','sourceRef','sourceGeneration','sourceAuthorityRef','sourceAuthorityFence',
    'authorizerUserId','issuingAuthorityKind','issuingAuthorityRef','issuingAuthorityFence'])
    ||jsonb_build_object('authorityKind','job_claim','authorityRef',receipt.id,'authorityFence',receipt.fence,
      'evidenceDigest',receipt.nonce_digest,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $resolve$;

CREATE FUNCTION security.dispatch_tick_cadence(kind text) RETURNS integer
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $cadence$
 SELECT CASE kind WHEN 'board_webhook_renew_due' THEN 30 WHEN 'comms_subscription_renew' THEN 300
   WHEN 'comms_incremental_due' THEN 60 WHEN 'comms_endpoint_due' THEN 60 WHEN 'comms_meta_verify_due' THEN 900
   WHEN 'ticket_work_reconcile' THEN 60 WHEN 'agent_email_retention' THEN 3600
   WHEN 'membership_reconciliation_resume' THEN 60 WHEN 'membership_domain_revalidate' THEN 60
   WHEN 'registry_sync' THEN 300 WHEN 'deepsignal_key_separation' THEN 60
   WHEN 'core_code_descriptor_seed' THEN 300 WHEN 'runner_registration' THEN 30
   WHEN 'stale_runner_reap' THEN 15 ELSE NULL END
$cadence$;
CREATE FUNCTION security.dispatch_claim_control_tick(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $claim$
DECLARE control jsonb := security.require_control(input,'dispatch_claim_control_tick','nessie_dispatch_control');
  boot security.worker_boot_receipts; tick security.control_tick_claims; cadence integer; bucket timestamptz;
  nonce text := encode(public.gen_random_bytes(32),'hex');
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','kind']);
  IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Tick authority refused' USING ERRCODE='42501'; END IF;
  boot := security.dispatch_live_boot(control,input); cadence := security.dispatch_tick_cadence(input->>'kind');
  IF cadence IS NULL THEN RAISE EXCEPTION 'Uncompiled control cadence' USING ERRCODE='42501'; END IF;
  bucket := to_timestamp(floor(extract(epoch FROM statement_timestamp())/cadence)*cadence);
  INSERT INTO security.control_tick_claims(id,tick_kind,time_bucket,worker_boot_id,fence,nonce_digest,issued_at,lease_expires_at)
    VALUES(gen_random_uuid(),input->>'kind',bucket,boot.id,encode(public.gen_random_bytes(32),'hex'),
      encode(public.digest(nonce,'sha256'),'hex'),statement_timestamp(),statement_timestamp()+interval '60 seconds')
    ON CONFLICT(tick_kind,time_bucket) DO NOTHING RETURNING * INTO tick;
  IF tick.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('receiptId',tick.id,'tickKind',tick.tick_kind,'fence',tick.fence,'nonce',nonce,'workerBootId',boot.id);
END $claim$;
CREATE FUNCTION security.dispatch_settle_control_tick(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $settle$
DECLARE control jsonb := security.require_control(input,'dispatch_settle_control_tick','nessie_dispatch_control');
  boot security.worker_boot_receipts;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']);
  IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Tick authority refused' USING ERRCODE='42501'; END IF;
  boot := security.dispatch_live_boot(control,input);
  UPDATE security.control_tick_claims SET settled_at=statement_timestamp() WHERE id=(input->>'receiptId')::uuid
    AND worker_boot_id=boot.id AND fence=input->>'fence' AND tick_kind=input->>'tickKind'
    AND nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex') AND settled_at IS NULL
    AND lease_expires_at>statement_timestamp();
  RETURN to_jsonb(FOUND);
END $settle$;

DO $closure$
DECLARE function_row record;
BEGIN
  FOR function_row IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='security' AND p.proname IN ('job_bound_receipt','job_authority_active','job_scope_metadata',
      'resolve_claim_authority','dispatch_tick_cadence','dispatch_claim_control_tick','dispatch_settle_control_tick') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',function_row.signature);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',function_row.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_broker_owner',function_row.signature);
    IF function_row.proname IN ('dispatch_claim_control_tick','dispatch_settle_control_tick') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_control',function_row.signature);
    ELSIF function_row.proname IN ('job_authority_active','job_scope_metadata') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_scope_verifier',function_row.signature);
    ELSIF function_row.proname='resolve_claim_authority' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_auth_broker_owner',function_row.signature);
    END IF;
  END LOOP;
END $closure$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('job_bound_receipt','job_authority_active','job_scope_metadata','resolve_claim_authority','dispatch_tick_cadence',
 'dispatch_claim_control_tick','dispatch_settle_control_tick');
