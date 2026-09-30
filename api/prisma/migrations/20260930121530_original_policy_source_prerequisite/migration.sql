-- Ordered prerequisite for immutable POLICY216. This is the actual original
-- source verifier; missing claim metadata refuses until its immutable registry
-- is installed. Existing final definitions are never replaced on upgrade.
DO $install$
BEGIN
 IF to_regprocedure('security.claim_control_source_metadata(jsonb)') IS NULL THEN
  EXECUTE $definition$
CREATE FUNCTION security.claim_control_source_metadata(control jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE job record; sweep record; source jsonb; metadata jsonb;
  original_ref uuid; original_fence text; expiry timestamptz;
BEGIN
 IF control IS NULL OR control IS DISTINCT FROM security.current_control() OR control->>'issuerId'<>'dispatch'
  OR control->>'kind' NOT IN ('job_receipt','sweep_receipt') THEN RETURN NULL; END IF;
 IF to_regclass('security.job_claim_receipts') IS NULL
  OR to_regclass('security.sweep_claim_receipts') IS NULL
  OR to_regprocedure('security.source_authority_record(uuid,text)') IS NULL THEN RETURN NULL; END IF;
 IF control->>'kind'='job_receipt' THEN
  SELECT c.* INTO job FROM security.job_claim_receipts c JOIN public.queue_jobs q ON q.id=c.queue_job_id
   JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id JOIN security.scope_deployments d
    ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE c.id=(control->>'authorityRef')::uuid AND security.dispatch_receipt_control_matches(control,c)
    AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()
    AND c.admission_expires_at>statement_timestamp() AND c.admission_digest=c.nonce_digest
    AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp()
    AND q.isolation_state='active' AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing'
    AND q.organization_id=c.organization_id AND q.team_id=c.team_id AND q.attempt=c.attempt
    AND q.claim_receipt_id=c.id AND q.claim_fence=c.fence AND q.locked_until=c.lease_expires_at
    AND q.source_authority_ref=c.source_authority_ref AND q.source_authority_fence=c.source_authority_fence
    AND q.source_authority_kind=c.source_authority_kind;
  IF job.id IS NULL THEN RETURN NULL; END IF;
  original_ref := job.source_authority_ref; original_fence := job.source_authority_fence;
  expiry := LEAST(job.lease_expires_at,job.admission_expires_at);
 ELSE
  SELECT c.* INTO sweep FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
   JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE c.id=(control->>'authorityRef')::uuid AND security.dispatch_sweep_control_matches(control,c)
    AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()
    AND c.admission_expires_at>statement_timestamp() AND c.admission_digest=c.nonce_digest
    AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp();
  IF sweep.id IS NULL THEN RETURN NULL; END IF;
  metadata := security.dispatch_candidate_current(sweep.kind,sweep.source_variant,sweep.target_key);
  IF metadata IS NULL OR metadata->>'revision'<>sweep.target_revision
   OR metadata->>'organizationId'<>sweep.organization_id::text OR metadata->>'teamId'<>sweep.team_id::text THEN RETURN NULL; END IF;
  original_ref := sweep.source_authority_ref; original_fence := sweep.source_authority_fence;
  expiry := LEAST(sweep.lease_expires_at,sweep.admission_expires_at);
 END IF;
 source := security.source_authority_record(original_ref,original_fence);
 IF source IS NULL OR source->>'principalKind'<>'user'
  OR source->>'organizationId'<>control->>'organizationId' OR source->>'teamId'<>control->>'teamId'
  OR source->>'principalId'<>control->>'principalId' OR source->>'subjectVersion'<>control->>'subjectVersion' THEN RETURN NULL; END IF;
 RETURN source || jsonb_build_object('expiresAt',floor(extract(epoch FROM LEAST(expiry,
  to_timestamp((source->>'expiresAt')::numeric/1000),to_timestamp((control->>'expiresAt')::numeric/1000)))*1000)::bigint);
END $source$;
$definition$;
  ALTER FUNCTION security.claim_control_source_metadata(jsonb) OWNER TO nessie_dispatch_broker_owner;
  REVOKE ALL ON FUNCTION security.claim_control_source_metadata(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION security.claim_control_source_metadata(jsonb)
   TO nessie_scope_verifier,nessie_auth_broker_owner,nessie_policy_broker_owner;
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
   SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
    encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
    AND p.proname='claim_control_source_metadata' AND p.proargtypes='3802'::oidvector;
 END IF;
END $install$;
