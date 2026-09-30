-- A dispatch login owns no objects and reads no queue payload. All lifecycle writes are fixed and fenced.
ALTER TABLE security.job_claim_receipts ADD COLUMN admission_expires_at timestamptz;
GRANT SELECT,INSERT,UPDATE ON security.worker_boot_receipts,security.job_claim_receipts,security.control_tick_claims
  TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_dispatch ON security.worker_boot_receipts TO nessie_dispatch_broker_owner USING(true) WITH CHECK(true);
CREATE POLICY fixed_dispatch ON security.job_claim_receipts TO nessie_dispatch_broker_owner USING(true) WITH CHECK(true);
CREATE POLICY fixed_dispatch ON security.control_tick_claims TO nessie_dispatch_broker_owner USING(true) WITH CHECK(true);
GRANT SELECT ON security.scope_deployments TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_dispatch ON security.scope_deployments TO nessie_dispatch_broker_owner USING(singleton AND active);
GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,topic,status,attempt,max_attempts,enqueued_at,
  locked_until,started_at,completed_at,error_message,claim_receipt_id,claim_fence,authorizer_user_id,
  source_authority_kind,source_authority_ref,source_authority_fence) ON public.queue_jobs TO nessie_dispatch_broker_owner;
GRANT UPDATE(status,attempt,max_attempts,enqueued_at,locked_until,started_at,completed_at,error_message,
  claim_receipt_id,claim_fence) ON public.queue_jobs TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_dispatch_metadata ON public.queue_jobs TO nessie_dispatch_broker_owner
  USING(isolation_state='active' AND data_kind='TEAM_CONTENT_JOB' AND organization_id IS NOT NULL AND team_id IS NOT NULL)
  WITH CHECK(isolation_state='active' AND data_kind='TEAM_CONTENT_JOB' AND organization_id IS NOT NULL AND team_id IS NOT NULL);

CREATE FUNCTION security.dispatch_exact_input(input jsonb,keys text[]) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $exact$
BEGIN
  IF jsonb_typeof(input)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k
    WHERE k<>'_controlAssertion' AND NOT k=ANY(keys))
    OR EXISTS(SELECT 1 FROM unnest(keys) k WHERE NOT input ? k) THEN
    RAISE EXCEPTION 'Closed dispatch input required' USING ERRCODE='42501'; END IF;
END $exact$;

CREATE FUNCTION security.dispatch_live_boot(control jsonb,input jsonb) RETURNS security.worker_boot_receipts
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $boot$
DECLARE boot security.worker_boot_receipts;
BEGIN
  IF input->>'workerBootToken' !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Worker boot refused' USING ERRCODE='42501'; END IF;
  SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
    ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
    WHERE b.id=(input->>'workerBootId')::uuid AND b.boot_digest=encode(public.digest(input->>'workerBootToken','sha256'),'hex')
      AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp() FOR SHARE OF b;
  IF boot.id IS NULL OR control IS NULL OR control->>'issuerId'<>'dispatch'
    OR (control->>'kind'='worker_boot' AND (control->>'authorityRef'<>boot.id::text
      OR control->>'authorityFence'<>boot.generation::text
      OR control->>'evidenceDigest'<>boot.boot_digest
      OR encode(public.digest(control->>'principalId','sha256'),'hex')<>boot.worker_identity_digest)) THEN
    RAISE EXCEPTION 'Worker boot refused' USING ERRCODE='42501'; END IF;
  RETURN boot;
END $boot$;

CREATE FUNCTION security.dispatch_register_worker_boot(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $register$
DECLARE control jsonb := security.require_control(input,'dispatch_register_worker_boot','nessie_dispatch_control');
  boot security.worker_boot_receipts; deployment security.scope_deployments; worker_id uuid;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['workerInstanceId','token']);
  worker_id := (input->>'workerInstanceId')::uuid;
  IF control->>'kind'<>'deployment_service' OR control->>'issuerId'<>'nessie.deployment.service.v1'
    OR input->>'token' !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Deployment boot refused' USING ERRCODE='42501'; END IF;
  SELECT * INTO deployment FROM security.scope_deployments WHERE singleton AND active;
  IF deployment.audience IS NULL OR control->>'evidenceDigest'<>encode(public.digest(deployment.audience,'sha256'),'hex') THEN
    RAISE EXCEPTION 'Deployment boot refused' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie.worker.boot:'||worker_id::text,0));
  UPDATE security.worker_boot_receipts SET revoked_at=statement_timestamp()
    WHERE worker_identity_digest=encode(public.digest(worker_id::text,'sha256'),'hex') AND revoked_at IS NULL;
  INSERT INTO security.worker_boot_receipts(id,deployment_audience,worker_identity_digest,boot_digest,purpose,generation,issued_at,expires_at)
    VALUES(gen_random_uuid(),deployment.audience,encode(public.digest(worker_id::text,'sha256'),'hex'),
      encode(public.digest(input->>'token','sha256'),'hex'),'nessie.worker.boot.v1',deployment.generation,
      statement_timestamp(),statement_timestamp()+interval '90 seconds') RETURNING * INTO boot;
  RETURN jsonb_build_object('id',boot.id,'generation',boot.generation,'expiresAt',floor(extract(epoch FROM boot.expires_at)*1000)::bigint);
END $register$;

CREATE FUNCTION security.dispatch_heartbeat_worker_boot(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $heartbeat$
DECLARE control jsonb := security.require_control(input,'dispatch_heartbeat_worker_boot','nessie_dispatch_control');
  boot security.worker_boot_receipts;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken']);
  IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Worker boot refused' USING ERRCODE='42501'; END IF;
  boot := security.dispatch_live_boot(control,input);
  UPDATE security.worker_boot_receipts SET expires_at=statement_timestamp()+interval '90 seconds'
    WHERE id=boot.id AND revoked_at IS NULL AND expires_at>statement_timestamp() RETURNING * INTO boot;
  IF boot.id IS NULL THEN RAISE EXCEPTION 'Worker boot refused' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('id',boot.id,'generation',boot.generation,'expiresAt',floor(extract(epoch FROM boot.expires_at)*1000)::bigint);
END $heartbeat$;

CREATE FUNCTION security.dispatch_revoke_worker_boot(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $revoke$
DECLARE control jsonb := security.require_control(input,'dispatch_revoke_worker_boot','nessie_dispatch_control');
  boot security.worker_boot_receipts;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken']);
  IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Worker boot refused' USING ERRCODE='42501'; END IF;
  boot := security.dispatch_live_boot(control,input);
  UPDATE security.worker_boot_receipts SET revoked_at=statement_timestamp() WHERE id=boot.id;
  UPDATE security.job_claim_receipts SET settled_at=statement_timestamp() WHERE worker_boot_id=boot.id AND settled_at IS NULL;
  UPDATE security.control_tick_claims SET settled_at=statement_timestamp() WHERE worker_boot_id=boot.id AND settled_at IS NULL;
  RETURN 'true'::jsonb;
END $revoke$;

CREATE FUNCTION security.dispatch_claim_next_job(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $claim$
DECLARE control jsonb := security.require_control(input,'dispatch_claim_next_job','nessie_dispatch_control');
  boot security.worker_boot_receipts; candidate record; grant_row security.source_authority_grants;
  receipt security.job_claim_receipts; nonce text := encode(public.gen_random_bytes(32),'hex'); ttl integer;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','topic','ttlSeconds']);
  IF control->>'kind'<>'worker_boot' OR length(input->>'topic') NOT BETWEEN 1 AND 200
    OR input->>'topic' IN ('board-source.webhooks.renew','comms.subscriptions.renew','comms.sync.incremental-sweep',
      'comms.endpoint.sweep','comms.meta.verify-sweep','ticket-work.sweep','agent-email.retention.sweep',
      'automatic-membership.provision','automatic-membership.reconcile','automatic-membership.revalidate') THEN
    RAISE EXCEPTION 'Content claim refused' USING ERRCODE='42501'; END IF;
  ttl := (input->>'ttlSeconds')::integer;
  IF ttl NOT BETWEEN 3 AND 600 THEN RAISE EXCEPTION 'Invalid claim lease' USING ERRCODE='42501'; END IF;
  boot := security.dispatch_live_boot(control,input);
  SELECT q.id,q.organization_id,q.team_id,q.topic,q.attempt,q.source_authority_ref,q.source_authority_fence
    INTO candidate FROM public.queue_jobs q
    WHERE q.isolation_state='active' AND q.data_kind='TEAM_CONTENT_JOB' AND q.topic=input->>'topic'
      AND q.enqueued_at<=statement_timestamp() AND q.attempt<q.max_attempts
      AND (q.status='pending' OR (q.status='processing' AND q.locked_until<statement_timestamp()))
      AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=q.source_authority_ref
        AND g.source_kind=q.source_authority_kind AND security.source_authority_active(g.id,q.source_authority_fence,
          q.organization_id,q.team_id,g.principal_kind,g.principal_id,g.subject_version::text))
    ORDER BY q.enqueued_at,q.id FOR UPDATE OF q SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO grant_row FROM security.source_authority_grants WHERE id=candidate.source_authority_ref;
  UPDATE security.job_claim_receipts SET settled_at=statement_timestamp() WHERE queue_job_id=candidate.id AND settled_at IS NULL;
  INSERT INTO security.job_claim_receipts(id,queue_job_id,organization_id,team_id,job_kind,worker_boot_id,attempt,fence,
    nonce_digest,principal_kind,principal_id,subject_version,source_authority_kind,source_authority_ref,source_authority_fence,
    admission_digest,issued_at,lease_expires_at)
  VALUES(gen_random_uuid(),candidate.id,candidate.organization_id,candidate.team_id,candidate.topic,boot.id,candidate.attempt+1,
    encode(public.gen_random_bytes(32),'hex'),encode(public.digest(nonce,'sha256'),'hex'),grant_row.principal_kind,
    grant_row.principal_id,grant_row.subject_version,grant_row.source_kind,grant_row.id,grant_row.grant_fence,
    repeat('0',64),statement_timestamp(),statement_timestamp()+make_interval(secs=>ttl)) RETURNING * INTO receipt;
  UPDATE public.queue_jobs SET status='processing',attempt=receipt.attempt,claim_receipt_id=receipt.id,claim_fence=receipt.fence,
    locked_until=receipt.lease_expires_at,started_at=statement_timestamp(),completed_at=NULL,error_message=NULL WHERE id=candidate.id;
  RETURN jsonb_build_object('id',candidate.id,'topic',candidate.topic,'organizationId',receipt.organization_id,'teamId',receipt.team_id,
    'attempt',receipt.attempt,'receiptId',receipt.id,'fence',receipt.fence,'nonce',nonce,'workerBootId',boot.id,
    'leaseUntil',to_char(receipt.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $claim$;

CREATE FUNCTION security.dispatch_job_proof(input jsonb) RETURNS security.job_claim_receipts
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $proof$
DECLARE receipt security.job_claim_receipts; boot security.worker_boot_receipts;
BEGIN
  IF input->>'kind'<>'job' OR input->>'fence' !~ '^[0-9a-f]{64}$' OR input->>'nonce' !~ '^[0-9a-f]{64}$'
    OR input->>'workerBootToken' !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Claim refused' USING ERRCODE='42501'; END IF;
  SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
    ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
    WHERE b.id=(input->>'workerBootId')::uuid AND b.boot_digest=encode(public.digest(input->>'workerBootToken','sha256'),'hex')
      AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp() FOR SHARE OF b;
  IF boot.id IS NULL THEN RAISE EXCEPTION 'Claim refused' USING ERRCODE='42501'; END IF;
  -- Every lifecycle path locks the boot, then the queue row, then its receipt.
  -- A renewal and completion cannot take these locks in opposite orders.
  PERFORM q.id FROM public.queue_jobs q JOIN security.job_claim_receipts c ON c.queue_job_id=q.id
    WHERE c.id=(input->>'receiptId')::uuid AND c.worker_boot_id=boot.id AND c.fence=input->>'fence'
      AND c.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
    FOR UPDATE OF q;
  SELECT c.* INTO receipt FROM security.job_claim_receipts c JOIN public.queue_jobs q ON q.id=c.queue_job_id
    WHERE c.id=(input->>'receiptId')::uuid AND c.worker_boot_id=boot.id AND c.fence=input->>'fence'
      AND c.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
      AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()
      AND q.isolation_state='active' AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing'
      AND q.organization_id=c.organization_id AND q.team_id=c.team_id AND q.attempt=c.attempt
      AND q.claim_receipt_id=c.id AND q.claim_fence=c.fence AND q.locked_until=c.lease_expires_at
      AND q.source_authority_ref=c.source_authority_ref AND q.source_authority_fence=c.source_authority_fence
      AND q.source_authority_kind=c.source_authority_kind FOR UPDATE OF c;
  IF receipt.id IS NULL THEN RAISE EXCEPTION 'Claim refused' USING ERRCODE='42501'; END IF;
  RETURN receipt;
END $proof$;

CREATE FUNCTION security.dispatch_receipt_control_matches(control jsonb,receipt security.job_claim_receipts) RETURNS boolean
LANGUAGE sql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $match$
 SELECT control IS NOT NULL AND control->>'kind'='job_receipt' AND control->>'issuerId'='dispatch'
   AND control->>'authorityRef'=receipt.id::text AND control->>'authorityFence'=receipt.fence
   AND control->>'organizationId'=receipt.organization_id::text AND control->>'teamId'=receipt.team_id::text
   AND control->>'principalId'=receipt.principal_id AND control->>'subjectVersion'=receipt.subject_version::text
   AND control->>'evidenceDigest'=receipt.nonce_digest
$match$;

CREATE FUNCTION security.dispatch_admit_current_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $admit$
DECLARE control jsonb := security.require_control(input,'dispatch_admit_current_claim','nessie_dispatch_control');
  receipt security.job_claim_receipts;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']);
  receipt := security.dispatch_job_proof(input);
  IF NOT security.dispatch_receipt_control_matches(control,receipt) OR NOT security.source_authority_active(
    receipt.source_authority_ref,receipt.source_authority_fence,receipt.organization_id,receipt.team_id,
    receipt.principal_kind,receipt.principal_id,receipt.subject_version::text) THEN RETURN 'false'::jsonb; END IF;
  UPDATE security.job_claim_receipts SET admission_digest=receipt.nonce_digest,
    admission_expires_at=LEAST(lease_expires_at,to_timestamp((control->>'expiresAt')::numeric/1000)) WHERE id=receipt.id;
  RETURN 'true'::jsonb;
END $admit$;

CREATE FUNCTION security.dispatch_resolve_current_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $resolve$
DECLARE control jsonb := security.require_control(input,'dispatch_resolve_current_claim','nessie_dispatch_control');
  receipt security.job_claim_receipts;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']);
  receipt := security.dispatch_job_proof(input);
  IF NOT security.dispatch_receipt_control_matches(control,receipt) OR receipt.admission_expires_at<=statement_timestamp()
    OR receipt.admission_digest<>receipt.nonce_digest THEN RAISE EXCEPTION 'Claim refused' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('receiptId',receipt.id,'organizationId',receipt.organization_id,'teamId',receipt.team_id,
    'attempt',receipt.attempt,'fence',receipt.fence);
END $resolve$;

CREATE FUNCTION security.dispatch_renew_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $renew$
DECLARE control jsonb := security.require_control(input,'dispatch_renew_claim','nessie_dispatch_control');
  receipt security.job_claim_receipts; ttl integer;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken','ttlSeconds']);
  receipt := security.dispatch_job_proof(input); ttl := (input->>'ttlSeconds')::integer;
  IF ttl NOT BETWEEN 3 AND 600 OR NOT security.dispatch_receipt_control_matches(control,receipt)
    OR receipt.admission_expires_at<=statement_timestamp() OR receipt.admission_digest<>receipt.nonce_digest
    OR NOT security.source_authority_active(receipt.source_authority_ref,receipt.source_authority_fence,
      receipt.organization_id,receipt.team_id,receipt.principal_kind,receipt.principal_id,receipt.subject_version::text) THEN
    RETURN 'false'::jsonb; END IF;
  UPDATE security.job_claim_receipts SET lease_expires_at=statement_timestamp()+make_interval(secs=>ttl)
    WHERE id=receipt.id RETURNING * INTO receipt;
  UPDATE public.queue_jobs SET locked_until=receipt.lease_expires_at WHERE id=receipt.queue_job_id
    AND claim_receipt_id=receipt.id AND claim_fence=receipt.fence AND attempt=receipt.attempt;
  RETURN to_jsonb(FOUND);
END $renew$;

CREATE FUNCTION security.dispatch_settle_claim(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $settle$
DECLARE control jsonb := security.require_control(input,'dispatch_settle_claim','nessie_dispatch_control');
  receipt security.job_claim_receipts; boot security.worker_boot_receipts; delay_ms integer;
BEGIN
  PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken','outcome','delayMs']);
  IF control->>'kind'<>'worker_boot' OR input->>'outcome' NOT IN ('done','retry','abandoned','authority_revoked') THEN
    RAISE EXCEPTION 'Settle refused' USING ERRCODE='42501'; END IF;
  boot := security.dispatch_live_boot(control,input);
  BEGIN receipt := security.dispatch_job_proof(input); EXCEPTION WHEN insufficient_privilege THEN RETURN 'false'::jsonb; END;
  IF receipt.worker_boot_id<>boot.id THEN RETURN 'false'::jsonb; END IF;
  delay_ms := (input->>'delayMs')::integer;
  IF delay_ms NOT BETWEEN 0 AND 86400000 THEN RAISE EXCEPTION 'Settle delay refused' USING ERRCODE='42501'; END IF;
  -- Even completion must carry the most recent live admission. Revocation can only retire, never complete work.
  IF input->>'outcome'='done' AND (receipt.admission_expires_at IS NULL OR receipt.admission_expires_at<=statement_timestamp()
    OR receipt.admission_digest<>receipt.nonce_digest OR NOT security.source_authority_active(receipt.source_authority_ref,
      receipt.source_authority_fence,receipt.organization_id,receipt.team_id,receipt.principal_kind,receipt.principal_id,
      receipt.subject_version::text)) THEN RETURN 'false'::jsonb; END IF;
  UPDATE public.queue_jobs SET status=CASE WHEN input->>'outcome'='done' THEN 'done'
    WHEN input->>'outcome'='authority_revoked' OR (delay_ms=0 AND attempt>=max_attempts) THEN 'dead' ELSE 'pending' END,
    max_attempts=max_attempts+CASE WHEN delay_ms>0 THEN 1 ELSE 0 END,
    enqueued_at=CASE WHEN delay_ms>0 THEN statement_timestamp()+delay_ms*interval '1 millisecond' ELSE enqueued_at END,
    error_message=CASE WHEN input->>'outcome'='done' THEN NULL ELSE input->>'outcome' END,
    completed_at=CASE WHEN input->>'outcome'='done' THEN statement_timestamp() ELSE NULL END,locked_until=NULL
    WHERE id=receipt.queue_job_id AND claim_receipt_id=receipt.id AND claim_fence=receipt.fence AND attempt=receipt.attempt;
  IF NOT FOUND THEN RETURN 'false'::jsonb; END IF;
  UPDATE security.job_claim_receipts SET settled_at=statement_timestamp() WHERE id=receipt.id;
  RETURN 'true'::jsonb;
END $settle$;

CREATE FUNCTION security.dispatch_queue_transition_permitted(previous jsonb,updated jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $transition$
DECLARE control jsonb := security.current_control(); receipt security.job_claim_receipts;
BEGIN
  IF control IS NULL OR control->>'operation' NOT IN ('dispatch_claim_next_job','dispatch_renew_claim','dispatch_settle_claim')
    OR (previous-ARRAY['status','attempt','max_attempts','enqueued_at','locked_until','started_at','completed_at','error_message',
      'claim_receipt_id','claim_fence']) IS DISTINCT FROM (updated-ARRAY['status','attempt','max_attempts','enqueued_at',
      'locked_until','started_at','completed_at','error_message','claim_receipt_id','claim_fence']) THEN RETURN false; END IF;
  SELECT * INTO receipt FROM security.job_claim_receipts WHERE id=(updated->>'claim_receipt_id')::uuid
    AND queue_job_id=(updated->>'id')::uuid AND organization_id=(updated->>'organization_id')::uuid
    AND team_id=(updated->>'team_id')::uuid AND fence=updated->>'claim_fence'
    AND attempt=(updated->>'attempt')::integer AND settled_at IS NULL;
  IF receipt.id IS NULL THEN RETURN false; END IF;
  IF control->>'operation'='dispatch_claim_next_job' THEN
    RETURN control->>'kind'='worker_boot' AND control->>'authorityRef'=receipt.worker_boot_id::text
      AND (updated->>'status')='processing' AND (updated->>'attempt')::integer=(previous->>'attempt')::integer+1
      AND updated->>'max_attempts'=previous->>'max_attempts' AND updated->>'enqueued_at'=previous->>'enqueued_at'
      AND (updated->>'locked_until')::timestamptz=receipt.lease_expires_at
      AND updated->>'completed_at' IS NULL AND updated->>'error_message' IS NULL;
  ELSIF control->>'operation'='dispatch_renew_claim' THEN
    RETURN security.dispatch_receipt_control_matches(control,receipt)
      AND (previous-'locked_until')=(updated-'locked_until');
  END IF;
  RETURN control->>'kind'='worker_boot' AND control->>'authorityRef'=receipt.worker_boot_id::text
    AND (previous-ARRAY['status','max_attempts','enqueued_at','locked_until','completed_at','error_message'])
      =(updated-ARRAY['status','max_attempts','enqueued_at','locked_until','completed_at','error_message'])
    AND updated->>'locked_until' IS NULL AND (
      (updated->>'status' IN ('pending','dead') AND updated->>'error_message' IN ('retry','abandoned','authority_revoked')
        AND updated->>'completed_at' IS NULL)
      OR (updated->>'status'='done' AND updated->>'error_message' IS NULL AND updated->>'completed_at' IS NOT NULL));
END $transition$;

DO $closure$
DECLARE function_row record;
BEGIN
  FOR function_row IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='security' AND p.proname IN ('dispatch_exact_input','dispatch_live_boot','dispatch_job_proof','dispatch_receipt_control_matches','dispatch_queue_transition_permitted','dispatch_register_worker_boot','dispatch_heartbeat_worker_boot','dispatch_revoke_worker_boot','dispatch_claim_next_job','dispatch_admit_current_claim','dispatch_resolve_current_claim','dispatch_renew_claim','dispatch_settle_claim') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',function_row.signature);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',function_row.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_broker_owner',function_row.signature);
    IF function_row.proname = ANY(ARRAY['dispatch_register_worker_boot','dispatch_heartbeat_worker_boot','dispatch_revoke_worker_boot','dispatch_claim_next_job','dispatch_admit_current_claim','dispatch_resolve_current_claim','dispatch_renew_claim','dispatch_settle_claim']) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_control',function_row.signature);
    END IF;
  END LOOP;
END $closure$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
('dispatch_exact_input','dispatch_live_boot','dispatch_job_proof','dispatch_receipt_control_matches','dispatch_queue_transition_permitted','dispatch_register_worker_boot','dispatch_heartbeat_worker_boot','dispatch_revoke_worker_boot','dispatch_claim_next_job','dispatch_admit_current_claim','dispatch_resolve_current_claim','dispatch_renew_claim','dispatch_settle_claim');
SELECT security.record_table_contracts('security',ARRAY['worker_boot_receipts','job_claim_receipts','control_tick_claims','scope_deployments']);
SELECT security.record_table_contracts('public',ARRAY['queue_jobs']);
