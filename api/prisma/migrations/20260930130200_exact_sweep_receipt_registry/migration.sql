-- Private structural target references never expose a physical key to dispatch callers.
CREATE TABLE security.sweep_target_refs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text NOT NULL,source_variant text NOT NULL,
 target_table name NOT NULL,target_key text NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 revision text NOT NULL,metadata jsonb NOT NULL,last_claimed_at timestamptz,
 UNIQUE(kind,source_variant,target_table,target_key,organization_id,team_id)
);
CREATE TABLE security.sweep_claim_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),target_id uuid NOT NULL REFERENCES security.sweep_target_refs(id),
 target_table name NOT NULL,target_key text NOT NULL,kind text NOT NULL,source_variant text NOT NULL,
 organization_id uuid NOT NULL,team_id uuid NOT NULL,target_revision text NOT NULL,
 worker_boot_id uuid NOT NULL REFERENCES security.worker_boot_receipts(id),attempt integer NOT NULL CHECK(attempt>0),
 fence text NOT NULL CHECK(fence~'^[0-9a-f]{64}$'),nonce_digest text NOT NULL CHECK(nonce_digest~'^[0-9a-f]{64}$'),
 principal_kind text NOT NULL CHECK(principal_kind IN ('user','service')),principal_id text NOT NULL,
 subject_version bigint NOT NULL,authorizer_user_id uuid,
 source_authority_kind text,source_authority_ref uuid,source_authority_fence text,
 admission_digest text NOT NULL DEFAULT repeat('0',64) CHECK(admission_digest~'^[0-9a-f]{64}$'),
 admission_expires_at timestamptz,issued_at timestamptz NOT NULL,lease_expires_at timestamptz NOT NULL,settled_at timestamptz,
 effect_backend_pid integer,effect_full_xid text,effect_terminal boolean NOT NULL DEFAULT false,
 CHECK(lease_expires_at>issued_at),UNIQUE(target_id,attempt)
);
CREATE INDEX sweep_live_target ON security.sweep_claim_receipts(target_id,lease_expires_at) WHERE settled_at IS NULL;
DO $tables$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['sweep_target_refs','sweep_claim_receipts'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON security.%I TO nessie_dispatch_broker_owner',table_name);
  EXECUTE format('CREATE POLICY fixed_dispatch ON security.%I TO nessie_dispatch_broker_owner USING(true) WITH CHECK(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
    VALUES('security',table_name,'table','PRIVATE_AUTHORITY');
 END LOOP;
END $tables$;

CREATE FUNCTION security.dispatch_sweep_proof(input jsonb) RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $proof$
DECLARE receipt security.sweep_claim_receipts; metadata jsonb; boot security.worker_boot_receipts; target_id uuid;
BEGIN
 IF input->>'kind'<>'sweep' OR input->>'fence' !~ '^[0-9a-f]{64}$' OR input->>'nonce' !~ '^[0-9a-f]{64}$'
  OR input->>'workerBootToken' !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Sweep receipt refused' USING ERRCODE='42501'; END IF;
 SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE b.id=(input->>'workerBootId')::uuid AND b.boot_digest=encode(public.digest(input->>'workerBootToken','sha256'),'hex')
   AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp() FOR SHARE OF b;
 SELECT c.target_id INTO target_id FROM security.sweep_claim_receipts c WHERE c.id=(input->>'receiptId')::uuid
  AND c.worker_boot_id=boot.id AND c.fence=input->>'fence';
 PERFORM 1 FROM security.sweep_target_refs r WHERE r.id=target_id FOR UPDATE;
 SELECT * INTO receipt FROM security.sweep_claim_receipts c WHERE c.id=(input->>'receiptId')::uuid
  AND c.worker_boot_id=boot.id AND c.fence=input->>'fence' AND c.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
  AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp() AND c.source_authority_ref IS NOT NULL FOR UPDATE;
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'Sweep receipt refused' USING ERRCODE='42501'; END IF;
 metadata := security.dispatch_candidate_current(receipt.kind,receipt.source_variant,receipt.target_key);
 IF metadata IS NULL OR metadata->>'revision'<>receipt.target_revision
  OR metadata->>'organizationId'<>receipt.organization_id::text OR metadata->>'teamId'<>receipt.team_id::text THEN
  RAISE EXCEPTION 'Sweep target revision changed' USING ERRCODE='42501'; END IF;
 RETURN receipt;
END $proof$;

CREATE FUNCTION security.dispatch_sweep_control_matches(control jsonb,receipt security.sweep_claim_receipts) RETURNS boolean
LANGUAGE sql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $match$
 SELECT control IS NOT NULL AND control->>'kind'='sweep_receipt' AND control->>'issuerId'='dispatch'
  AND control->>'authorityRef'=receipt.id::text AND control->>'authorityFence'=receipt.fence
  AND control->>'organizationId'=receipt.organization_id::text AND control->>'teamId'=receipt.team_id::text
  AND control->>'principalId'=receipt.principal_id AND control->>'subjectVersion'=receipt.subject_version::text
  AND control->>'evidenceDigest'=receipt.nonce_digest
$match$;
CREATE FUNCTION security.resolve_sweep_authority(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $resolve$
DECLARE receipt security.sweep_claim_receipts := security.dispatch_sweep_proof(input); source jsonb; expiry timestamptz;
BEGIN
 source := security.source_authority_record(receipt.source_authority_ref,receipt.source_authority_fence);
 IF source IS NULL OR source->>'organizationId'<>receipt.organization_id::text OR source->>'teamId'<>receipt.team_id::text
  OR source->>'principalKind'<>receipt.principal_kind OR source->>'principalId'<>receipt.principal_id
  OR source->>'subjectVersion'<>receipt.subject_version::text THEN RETURN NULL; END IF;
 expiry := LEAST(receipt.lease_expires_at,statement_timestamp()+interval '30 seconds',
  (SELECT b.expires_at FROM security.worker_boot_receipts b WHERE b.id=receipt.worker_boot_id),
  to_timestamp((source->>'expiresAt')::numeric/1000));
 RETURN (source-ARRAY['sourceKind','sourceRef','sourceGeneration','sourceAuthorityRef','sourceAuthorityFence',
  'authorizerUserId','issuingAuthorityKind','issuingAuthorityRef','issuingAuthorityFence'])
  ||jsonb_build_object('authorityKind','sweep_claim','authorityRef',receipt.id,'authorityFence',receipt.fence,
   'evidenceDigest',receipt.nonce_digest,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $resolve$;

CREATE FUNCTION security.sweep_bound_receipt(fields jsonb) RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $bound$
DECLARE receipt security.sweep_claim_receipts; metadata jsonb;
BEGIN
 IF fields->>12<>'sweep_claim' THEN RETURN NULL; END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.id=(fields->>13)::uuid AND c.fence=fields->>14 AND c.organization_id=(fields->>7)::uuid
   AND c.team_id=(fields->>8)::uuid AND c.principal_kind=fields->>9 AND c.principal_id=fields->>10
   AND c.subject_version::text=fields->>11 AND c.settled_at IS NULL AND b.revoked_at IS NULL
   AND b.expires_at>statement_timestamp() AND c.lease_expires_at>statement_timestamp()
   AND c.admission_expires_at>statement_timestamp() AND c.admission_digest=c.nonce_digest
   AND (fields->>18)::bigint<=floor(extract(epoch FROM c.admission_expires_at)*1000)::bigint
   AND security.source_authority_active(c.source_authority_ref,c.source_authority_fence,c.organization_id,c.team_id,
     c.principal_kind,c.principal_id,c.subject_version::text);
 IF receipt.id IS NULL THEN RETURN NULL; END IF;
 metadata := security.dispatch_candidate_current(receipt.kind,receipt.source_variant,receipt.target_key);
 IF receipt.effect_terminal AND receipt.effect_backend_pid=pg_backend_pid()
   AND receipt.effect_full_xid=pg_current_xact_id()::text THEN RETURN receipt; END IF;
 IF metadata IS NULL OR metadata->>'revision'<>receipt.target_revision
  OR metadata->>'organizationId'<>receipt.organization_id::text OR metadata->>'teamId'<>receipt.team_id::text THEN RETURN NULL; END IF;
 RETURN receipt;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $bound$;
CREATE FUNCTION security.sweep_authority_active(fields jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
 SELECT (security.sweep_bound_receipt(fields)).id IS NOT NULL
$active$;
CREATE FUNCTION security.sweep_scope_metadata(fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE receipt security.sweep_claim_receipts := security.sweep_bound_receipt(fields); source jsonb;
BEGIN
 IF receipt.id IS NULL THEN RETURN NULL; END IF;
 source := security.source_authority_record(receipt.source_authority_ref,receipt.source_authority_fence);
 IF source IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('scopeMode',source->>'sourceMode','sweepKind',receipt.kind,'sweepSourceVariant',receipt.source_variant,
  'sweepTargetId',receipt.target_id,'sweepTargetTable',receipt.target_table,'sweepTargetKey',receipt.target_key,
  'sweepTargetRevision',receipt.target_revision,'workerBootId',receipt.worker_boot_id,'claimAttempt',receipt.attempt,
  'sourceAuthorityKind',receipt.source_authority_kind,'sourceAuthorityRef',receipt.source_authority_ref,
  'sourceAuthorityFence',receipt.source_authority_fence,'authorizerUserId',source->>'authorizerUserId',
  'sourceKind',source->>'sourceKind','sourceRef',source->>'sourceRef','sourceGeneration',source->>'sourceGeneration');
END $metadata$;

CREATE FUNCTION security.dispatch_admit_current_sweep_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $admit$
DECLARE control jsonb := security.require_control(input,'dispatch_admit_current_sweep_claim','nessie_dispatch_control');
 receipt security.sweep_claim_receipts := security.dispatch_sweep_proof(input);
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']);
 IF NOT security.dispatch_sweep_control_matches(control,receipt) OR NOT security.source_authority_active(
  receipt.source_authority_ref,receipt.source_authority_fence,receipt.organization_id,receipt.team_id,
  receipt.principal_kind,receipt.principal_id,receipt.subject_version::text) THEN RETURN 'false'::jsonb; END IF;
 UPDATE security.sweep_claim_receipts SET admission_digest=nonce_digest,
  admission_expires_at=LEAST(lease_expires_at,to_timestamp((control->>'expiresAt')::numeric/1000)) WHERE id=receipt.id;
 RETURN 'true'::jsonb;
END $admit$;
CREATE FUNCTION security.dispatch_resolve_current_sweep_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $resolve$
DECLARE control jsonb := security.require_control(input,'dispatch_resolve_current_sweep_claim','nessie_dispatch_control');
 receipt security.sweep_claim_receipts := security.dispatch_sweep_proof(input);
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']);
 IF NOT security.dispatch_sweep_control_matches(control,receipt) OR receipt.admission_expires_at IS NULL
  OR receipt.admission_expires_at<=statement_timestamp() OR receipt.admission_digest<>receipt.nonce_digest THEN
  RAISE EXCEPTION 'Sweep admission refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('receiptId',receipt.id,'organizationId',receipt.organization_id,'teamId',receipt.team_id,
  'revision',receipt.target_revision,'sourceVariant',receipt.source_variant);
END $resolve$;
CREATE FUNCTION security.dispatch_renew_sweep_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $renew$
DECLARE control jsonb := security.require_control(input,'dispatch_renew_sweep_claim','nessie_dispatch_control');
 receipt security.sweep_claim_receipts := security.dispatch_sweep_proof(input); ttl integer := (input->>'ttlSeconds')::integer;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken','ttlSeconds']);
 IF ttl NOT BETWEEN 3 AND 120 OR NOT security.dispatch_sweep_control_matches(control,receipt)
  OR receipt.admission_expires_at IS NULL OR receipt.admission_expires_at<=statement_timestamp()
  OR receipt.admission_digest<>receipt.nonce_digest OR NOT security.source_authority_active(receipt.source_authority_ref,
   receipt.source_authority_fence,receipt.organization_id,receipt.team_id,receipt.principal_kind,receipt.principal_id,
   receipt.subject_version::text) THEN RETURN 'false'::jsonb; END IF;
 UPDATE security.sweep_claim_receipts SET lease_expires_at=statement_timestamp()+make_interval(secs=>ttl)
  WHERE id=receipt.id;
 RETURN to_jsonb(FOUND);
END $renew$;
CREATE FUNCTION security.dispatch_settle_sweep_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $settle$
DECLARE control jsonb := security.require_control(input,'dispatch_settle_sweep_claim','nessie_dispatch_control');
 boot security.worker_boot_receipts;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']);
 IF control->>'kind'<>'worker_boot' OR input->>'kind'<>'sweep' THEN RAISE EXCEPTION 'Sweep settle refused' USING ERRCODE='42501'; END IF;
 boot := security.dispatch_live_boot(control,input);
 UPDATE security.sweep_claim_receipts SET settled_at=statement_timestamp()
  WHERE id=(input->>'receiptId')::uuid AND worker_boot_id=boot.id AND fence=input->>'fence'
   AND nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex') AND settled_at IS NULL;
 RETURN to_jsonb(FOUND);
END $settle$;

CREATE FUNCTION security.dispatch_resolve_admitted_sweep_target_key(input jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $key$
DECLARE scope jsonb := security.require_team_scope(); receipt security.sweep_claim_receipts;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId']);
 IF scope->>'authorityKind'<>'sweep_claim' OR scope->>'authorityRef'<>input->>'receiptId'
  OR scope->>'sweepKind'<>input->>'kind' THEN RAISE EXCEPTION 'Admitted target required' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM security.sweep_claim_receipts WHERE id=(scope->>'authorityRef')::uuid
  AND organization_id=(scope->>'organizationId')::uuid AND team_id=(scope->>'teamId')::uuid
  AND fence=scope->>'authorityFence' AND settled_at IS NULL AND lease_expires_at>statement_timestamp();
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'Admitted target refused' USING ERRCODE='42501'; END IF;
 RETURN receipt.target_key;
END $key$;

-- AUTH can retain the original source while creating a new exact configured target.
-- Its signed control envelope must be the one consumed in this same backend transaction.
CREATE FUNCTION security.claim_control_source_metadata(control jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE job security.job_claim_receipts; sweep security.sweep_claim_receipts; source jsonb; metadata jsonb;
  original_ref uuid; original_fence text; expiry timestamptz;
BEGIN
 IF control IS NULL OR control IS DISTINCT FROM security.current_control() OR control->>'issuerId'<>'dispatch'
  OR control->>'kind' NOT IN ('job_receipt','sweep_receipt') THEN RETURN NULL; END IF;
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

DO $closure$
DECLARE function_row record;
BEGIN
 FOR function_row IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN ('dispatch_sweep_proof','dispatch_sweep_control_matches',
   'resolve_sweep_authority','sweep_bound_receipt','sweep_authority_active','sweep_scope_metadata',
   'dispatch_admit_current_sweep_claim','dispatch_resolve_current_sweep_claim','dispatch_renew_sweep_claim',
   'dispatch_settle_sweep_claim','dispatch_resolve_admitted_sweep_target_key','claim_control_source_metadata') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',function_row.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',function_row.signature);
  IF function_row.proname IN ('dispatch_admit_current_sweep_claim','dispatch_resolve_current_sweep_claim',
    'dispatch_renew_sweep_claim','dispatch_settle_sweep_claim') THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_control',function_row.signature);
  ELSIF function_row.proname IN ('sweep_authority_active','sweep_scope_metadata','claim_control_source_metadata') THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_scope_verifier',function_row.signature);
  ELSIF function_row.proname='dispatch_resolve_admitted_sweep_target_key' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',function_row.signature);
  END IF;
  IF function_row.proname='claim_control_source_metadata' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_auth_broker_owner',function_row.signature);
  END IF;
 END LOOP;
END $closure$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('dispatch_sweep_proof','dispatch_sweep_control_matches','resolve_sweep_authority','sweep_bound_receipt',
  'sweep_authority_active','sweep_scope_metadata','dispatch_admit_current_sweep_claim','dispatch_resolve_current_sweep_claim',
  'dispatch_renew_sweep_claim','dispatch_settle_sweep_claim','dispatch_resolve_admitted_sweep_target_key','claim_control_source_metadata');
SELECT security.record_table_contracts('security',ARRAY['sweep_target_refs','sweep_claim_receipts']);
