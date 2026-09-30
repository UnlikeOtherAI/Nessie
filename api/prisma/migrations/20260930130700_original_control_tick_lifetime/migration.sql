-- A cadence is owned by one original boot and fenced lease, including every purpose continuation.
DO $original$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM security.protected_catalogue r JOIN pg_proc p
  ON r.schema_name='security' AND r.object_name=p.proname AND r.signature=p.proargtypes::text
  JOIN pg_namespace n ON n.oid=p.pronamespace AND n.nspname='security'
  WHERE r.object_kind='function' AND p.proname='dispatch_claim_control_tick'
   AND r.definition_digest=security.function_contract_digest(p.oid)
   AND r.privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')) THEN
  RAISE EXCEPTION 'Original cadence contract changed';
 END IF;
END $original$;

CREATE FUNCTION security.control_tick_proof_active(input jsonb,expected_kind text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
DECLARE control jsonb := security.current_control(); boot security.worker_boot_receipts;
BEGIN
 IF control IS NULL OR control->>'kind'<>'worker_boot' OR input->>'tickKind'<>expected_kind
  OR security.dispatch_tick_cadence(expected_kind) IS NULL THEN RETURN false; END IF;
 boot := security.dispatch_live_boot(control,input);
 RETURN EXISTS(SELECT 1 FROM security.control_tick_claims t WHERE t.id=(input->>'receiptId')::uuid
  AND t.worker_boot_id=boot.id AND t.tick_kind=expected_kind AND t.fence=input->>'fence'
  AND t.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
  AND t.settled_at IS NULL AND t.lease_expires_at>statement_timestamp());
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $active$;

CREATE OR REPLACE FUNCTION security.dispatch_claim_control_tick(input jsonb) RETURNS jsonb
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
   encode(public.digest(nonce,'sha256'),'hex'),statement_timestamp(),
   LEAST(boot.expires_at,statement_timestamp()+interval '60 seconds'))
  ON CONFLICT(tick_kind,time_bucket) DO UPDATE SET worker_boot_id=EXCLUDED.worker_boot_id,fence=EXCLUDED.fence,
   nonce_digest=EXCLUDED.nonce_digest,issued_at=EXCLUDED.issued_at,lease_expires_at=EXCLUDED.lease_expires_at
  WHERE security.control_tick_claims.settled_at IS NULL
   AND security.control_tick_claims.lease_expires_at<=statement_timestamp() RETURNING * INTO tick;
 IF tick.id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('receiptId',tick.id,'tickKind',tick.tick_kind,'fence',tick.fence,'nonce',nonce,'workerBootId',boot.id);
END $claim$;

CREATE FUNCTION security.dispatch_validate_control_tick(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $validate$
DECLARE control jsonb := security.require_control(input,'dispatch_validate_control_tick','nessie_dispatch_control');
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']);
 RETURN to_jsonb(security.control_tick_proof_active(input,input->>'tickKind'));
END $validate$;

CREATE FUNCTION security.dispatch_renew_control_tick(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $renew$
DECLARE control jsonb := security.require_control(input,'dispatch_renew_control_tick','nessie_dispatch_control');
 boot security.worker_boot_receipts;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']);
 IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Tick authority refused' USING ERRCODE='42501'; END IF;
 boot := security.dispatch_live_boot(control,input);
 UPDATE security.control_tick_claims t SET lease_expires_at=LEAST(boot.expires_at,statement_timestamp()+interval '60 seconds')
  WHERE t.id=(input->>'receiptId')::uuid AND t.worker_boot_id=boot.id AND t.tick_kind=input->>'tickKind'
   AND security.dispatch_tick_cadence(t.tick_kind) IS NOT NULL AND t.fence=input->>'fence'
   AND t.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
   AND t.settled_at IS NULL AND t.lease_expires_at>statement_timestamp();
 RETURN to_jsonb(FOUND);
END $renew$;

DO $closure$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN ('control_tick_proof_active','dispatch_claim_control_tick',
   'dispatch_validate_control_tick','dispatch_renew_control_tick') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_broker_owner',f.signature);
  IF f.proname='control_tick_proof_active' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_auth_broker_owner,nessie_policy_broker_owner,nessie_descriptor_broker_owner',f.signature);
  ELSE
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_control',f.signature);
  END IF;
 END LOOP;
END $closure$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('control_tick_proof_active','dispatch_claim_control_tick','dispatch_validate_control_tick','dispatch_renew_control_tick')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
