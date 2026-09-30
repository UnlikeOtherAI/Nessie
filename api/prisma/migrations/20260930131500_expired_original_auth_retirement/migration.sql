-- Fixed metadata-only retirement. Original cookie capture215 is a prerequisite;
-- no serving login scans or returns encrypted handles, cookie hashes or family IDs.
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_auth_erasure_owner') THEN
  CREATE ROLE nessie_auth_erasure_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_auth_erasure_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe fixed auth erasure owner'; END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_auth_erasure_owner;
GRANT EXECUTE ON FUNCTION security.require_control(jsonb,text,text),security.current_control(),
 security.control_tick_proof_active(jsonb,text),security.dispatch_exact_input(jsonb,text[]) TO nessie_auth_erasure_owner;

-- A source lock can outlive the statement snapshot. Every fixed purpose must
-- recheck actual elapsed DB time, including the original BOOT and signed cap.
CREATE OR REPLACE FUNCTION security.control_tick_proof_active(input jsonb,expected_kind text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
DECLARE control jsonb:=security.current_control();boot security.worker_boot_receipts;
BEGIN
 IF control IS NULL OR control->>'kind' IS DISTINCT FROM 'worker_boot'
  OR input->>'tickKind' IS DISTINCT FROM expected_kind OR security.dispatch_tick_cadence(expected_kind) IS NULL
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN false; END IF;
 boot:=security.dispatch_live_boot(control,input);
 IF boot.expires_at<=clock_timestamp() THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM security.control_tick_claims t WHERE t.id=(input->>'receiptId')::uuid
  AND t.worker_boot_id=boot.id AND t.tick_kind=expected_kind AND t.fence=input->>'fence'
  AND t.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
  AND t.settled_at IS NULL AND t.lease_expires_at>clock_timestamp());
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $active$;

ALTER FUNCTION security.dispatch_tick_cadence(text) RENAME TO dispatch_tick_cadence_before_auth_erasure;
UPDATE security.protected_catalogue SET object_name='dispatch_tick_cadence_before_auth_erasure'
 WHERE schema_name='security' AND object_name='dispatch_tick_cadence' AND object_kind='function' AND signature='25';
CREATE FUNCTION security.dispatch_tick_cadence(kind text) RETURNS integer
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $cadence$
 SELECT CASE WHEN $1='expired_refresh_retirement' THEN 300
  ELSE security.dispatch_tick_cadence_before_auth_erasure($1) END
$cadence$;
ALTER FUNCTION security.dispatch_tick_cadence(text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_tick_cadence(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_tick_cadence(text) TO nessie_dispatch_control;

GRANT SELECT(family_id,last_local_token_id,refresh_token_expires_at),DELETE
 ON public.uoa_session_credentials TO nessie_auth_erasure_owner;
GRANT SELECT(id,family_id,expires_at,revoked_at),UPDATE(revoked_at)
 ON public.refresh_tokens TO nessie_auth_erasure_owner;
GRANT SELECT(family_id),DELETE ON security.uoa_family_use_receipts TO nessie_auth_erasure_owner;
GRANT SELECT(family_id,revoked_at),UPDATE(revoked_at)
 ON security.push_registration_bindings TO nessie_auth_erasure_owner;
GRANT SELECT(token_id),DELETE ON security.refresh_cookie_bindings TO nessie_auth_erasure_owner;
GRANT SELECT(family_id,token_id,successor_token_id),DELETE
 ON security.refresh_cookie_use_receipts TO nessie_auth_erasure_owner;
DO $policies$ DECLARE source record; BEGIN
 FOR source IN SELECT * FROM (VALUES
  ('public','uoa_session_credentials'),('public','refresh_tokens'),
  ('security','uoa_family_use_receipts'),('security','push_registration_bindings'),
  ('security','refresh_cookie_bindings'),('security','refresh_cookie_use_receipts')) x(schema_name,table_name) LOOP
  EXECUTE format('CREATE POLICY fixed_original_auth_erasure ON %I.%I TO nessie_auth_erasure_owner
   USING(security.current_control()->>''operation''=''auth_retire_expired_auth_state'')
   WITH CHECK(security.current_control()->>''operation''=''auth_retire_expired_auth_state'')',
   source.schema_name,source.table_name);
 END LOOP;
END $policies$;

CREATE FUNCTION security.auth_retire_expired_auth_state(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retire$
DECLARE control jsonb := security.require_control(input,'auth_retire_expired_auth_state','nessie_auth_control');
 family uuid;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['purpose','workerBootId','workerBootToken','receiptId','fence',
  'nonce','tickKind']);
 IF input->>'purpose' IS DISTINCT FROM 'expired_refresh_retirement'
  OR NOT security.control_tick_proof_active(input,'expired_refresh_retirement') THEN
  RAISE EXCEPTION 'Original auth retirement refused' USING ERRCODE='42501'; END IF;
 FOR family IN SELECT expired.family_id FROM (
  SELECT c.family_id FROM public.uoa_session_credentials c
   JOIN public.refresh_tokens t ON t.id=c.last_local_token_id AND t.family_id=c.family_id
   WHERE c.refresh_token_expires_at<=clock_timestamp() OR t.expires_at<=clock_timestamp()
  UNION
  SELECT t.family_id FROM public.refresh_tokens t
   WHERE NOT EXISTS(SELECT 1 FROM public.uoa_session_credentials c WHERE c.family_id=t.family_id)
   GROUP BY t.family_id HAVING max(t.expires_at)<=clock_timestamp()
 ) expired ORDER BY expired.family_id LIMIT 100 LOOP
  -- The upstream-handle CAS and local cookie CAS take these same locks in this order.
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||family::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||family::text,0));
  IF NOT security.control_tick_proof_active(input,'expired_refresh_retirement') THEN
   RAISE EXCEPTION 'Original auth retirement expired' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM public.uoa_session_credentials c WHERE c.family_id=family) THEN
   IF NOT EXISTS(SELECT 1 FROM public.uoa_session_credentials c JOIN public.refresh_tokens t
    ON t.id=c.last_local_token_id AND t.family_id=c.family_id WHERE c.family_id=family
    AND (c.refresh_token_expires_at<=clock_timestamp() OR t.expires_at<=clock_timestamp())) THEN CONTINUE; END IF;
  ELSIF NOT EXISTS(SELECT 1 FROM public.refresh_tokens t WHERE t.family_id=family)
   OR EXISTS(SELECT 1 FROM public.refresh_tokens t WHERE t.family_id=family AND t.expires_at>clock_timestamp()) THEN
   CONTINUE;
  END IF;
  DELETE FROM security.refresh_cookie_use_receipts r WHERE r.family_id=family
   OR r.token_id IN (SELECT t.id FROM public.refresh_tokens t WHERE t.family_id=family)
   OR r.successor_token_id IN (SELECT t.id FROM public.refresh_tokens t WHERE t.family_id=family);
  DELETE FROM security.refresh_cookie_bindings b WHERE b.token_id IN (
   SELECT t.id FROM public.refresh_tokens t WHERE t.family_id=family);
  DELETE FROM security.uoa_family_use_receipts WHERE family_id=family;
  UPDATE security.push_registration_bindings SET revoked_at=clock_timestamp()
   WHERE family_id=family AND revoked_at IS NULL;
  UPDATE public.refresh_tokens SET revoked_at=clock_timestamp() WHERE family_id=family AND revoked_at IS NULL;
  DELETE FROM public.uoa_session_credentials WHERE family_id=family;
 END LOOP;
 RETURN jsonb_build_object('retired',true);
END $retire$;
ALTER FUNCTION security.auth_retire_expired_auth_state(jsonb) OWNER TO nessie_auth_erasure_owner;
REVOKE ALL ON FUNCTION security.auth_retire_expired_auth_state(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_retire_expired_auth_state(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('dispatch_tick_cadence','dispatch_tick_cadence_before_auth_erasure','auth_retire_expired_auth_state',
  'require_control','current_control','control_tick_proof_active','dispatch_exact_input')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['uoa_family_use_receipts','push_registration_bindings',
 'refresh_cookie_bindings','refresh_cookie_use_receipts']);
SELECT security.record_table_contracts('public',ARRAY['uoa_session_credentials','refresh_tokens']);
