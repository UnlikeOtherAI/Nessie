-- The original genuine BOOT supplies only a fixed local bootstrap challenge.
CREATE FUNCTION security.local_bootstrap_original_boot_active(original jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $boot$
DECLARE boot security.worker_boot_receipts;
BEGIN
 IF original IS NULL OR original->>'kind' IS DISTINCT FROM 'worker_boot'
  OR original->>'issuerId' IS DISTINCT FROM 'dispatch'
  OR original->>'operation' IS DISTINCT FROM 'auth_begin_purpose_capability'
  OR original->>'organizationId' IS NOT NULL OR original->>'teamId' IS NOT NULL
  OR original->>'subjectVersion' IS NOT NULL OR original->>'uoaSubject' IS NOT NULL
  OR original->>'externalOrganizationId' IS NOT NULL OR original->>'externalTeamId' IS NOT NULL THEN RETURN false; END IF;
 SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE b.id=(original->>'authorityRef')::uuid AND b.generation::text=original->>'authorityFence'
   AND b.boot_digest=original->>'evidenceDigest'
   AND b.worker_identity_digest=encode(public.digest(original->>'principalId','sha256'),'hex')
   AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp() FOR SHARE OF b;
 RETURN boot.id IS NOT NULL AND boot.expires_at>clock_timestamp();
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $boot$;
ALTER FUNCTION security.local_bootstrap_original_boot_active(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_original_boot_active(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_original_boot_active(jsonb) TO nessie_auth_broker_owner,nessie_data_owner;

CREATE FUNCTION security.guard_local_bootstrap_producer_commit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $producer$
BEGIN
 IF NEW.original_control IS DISTINCT FROM security.current_control()
  OR NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text
  OR (NEW.original_control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  OR NOT security.local_bootstrap_original_boot_active(NEW.original_control) THEN
  RAISE EXCEPTION 'Original local preparation source cannot commit' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $producer$;
ALTER FUNCTION security.guard_local_bootstrap_producer_commit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.guard_local_bootstrap_producer_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_local_bootstrap_producer_commit AFTER INSERT ON security.local_bootstrap_producer_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.guard_local_bootstrap_producer_commit();

CREATE FUNCTION security.guard_local_bootstrap_prepare_commit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $commit$
BEGIN
 IF NEW.prepared_backend_pid<>pg_backend_pid() OR NEW.prepared_full_xid<>pg_current_xact_id()::text
  OR NEW.original_boot_control IS DISTINCT FROM security.current_control()
  OR (NEW.original_boot_control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  OR NOT security.local_readiness_active() OR NOT security.local_bootstrap_original_boot_active(NEW.original_boot_control) THEN
  RAISE EXCEPTION 'Original local setup issuance cannot commit' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $commit$;
ALTER FUNCTION security.guard_local_bootstrap_prepare_commit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.guard_local_bootstrap_prepare_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_local_bootstrap_prepare_commit AFTER INSERT ON security.local_bootstrap_challenges
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.guard_local_bootstrap_prepare_commit();

CREATE FUNCTION security.local_bootstrap_source_active(challenge_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $source$
DECLARE c security.local_bootstrap_challenges; control jsonb:=security.current_control();
BEGIN
 SELECT * INTO c FROM security.local_bootstrap_challenges WHERE id=challenge_id;
 RETURN c.id IS NOT NULL AND c.consumed_at IS NULL AND c.expires_at>clock_timestamp()
  AND c.backend_pid=pg_backend_pid() AND c.full_xid=pg_current_xact_id()::text
  AND c.use_nonce::text=control->>'nonce' AND c.consuming_control=control
  AND control->>'operation'='auth_bootstrap_local_install' AND control->>'kind'='local_install'
  AND control->>'issuerId'='nessie.local.bootstrap.v1' AND control->>'evidenceDigest'=c.token_digest
  AND (control->>'expiresAt')::bigint>floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  AND security.local_readiness_active() AND security.local_bootstrap_original_boot_active(c.original_boot_control)
  AND EXISTS(SELECT 1 FROM security.local_installation_readiness r WHERE r.id=c.readiness_id AND r.singleton);
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $source$;
ALTER FUNCTION security.local_bootstrap_source_active(uuid) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_source_active(uuid) FROM PUBLIC;

ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_purpose_capability_before_local_bootstrap;
REVOKE EXECUTE ON FUNCTION security.auth_begin_purpose_capability_before_local_bootstrap(jsonb) FROM nessie_auth_control;
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $prepare$
DECLARE control jsonb; readiness security.local_installation_readiness; challenge security.local_bootstrap_challenges;
BEGIN
 IF input->>'purpose' IS DISTINCT FROM 'prepare_local_bootstrap' THEN
  RETURN security.auth_begin_purpose_capability_before_local_bootstrap(input); END IF;
 -- Serialize before creating a private nonce receipt, matching the offline
 -- inventory lock order. The signed source is validated afresh after this wait.
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 control:=security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 IF input-'_controlAssertion'-ARRAY['purpose','tokenHash']<>'{}'::jsonb
  OR jsonb_typeof(input->'tokenHash') IS DISTINCT FROM 'string' OR input->>'tokenHash' !~ '^[0-9a-f]{64}$'
  OR control->>'kind' IS DISTINCT FROM 'worker_boot'
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  OR NOT security.local_bootstrap_original_boot_active(control) THEN
  RAISE EXCEPTION 'Original local bootstrap BOOT refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.local_bootstrap_producer_receipts(nonce,original_control,frame_digest,backend_pid,full_xid)
 VALUES((control->>'nonce')::uuid,control,encode(public.digest(current_setting('nessie.control_assertion',true),'sha256'),'hex'),
  pg_backend_pid(),pg_current_xact_id()::text);
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton FOR UPDATE;
 IF NOT security.local_readiness_active() THEN RETURN jsonb_build_object('available',false); END IF;
 SELECT * INTO challenge FROM security.local_bootstrap_challenges WHERE token_digest=input->>'tokenHash';
 IF challenge.id IS NULL THEN
  INSERT INTO security.local_bootstrap_challenges(readiness_id,token_digest,issuing_boot_id,
   issuing_boot_generation,original_boot_control,expires_at)
  VALUES(readiness.id,input->>'tokenHash',(control->>'authorityRef')::uuid,(control->>'authorityFence')::bigint,
   control,clock_timestamp()+interval '15 minutes') RETURNING * INTO challenge;
 END IF;
 IF challenge.readiness_id IS DISTINCT FROM readiness.id
  OR challenge.issuing_boot_id::text IS DISTINCT FROM control->>'authorityRef'
  OR challenge.issuing_boot_generation::text IS DISTINCT FROM control->>'authorityFence'
  OR challenge.original_boot_control->>'evidenceDigest' IS DISTINCT FROM control->>'evidenceDigest'
  OR challenge.consumed_at IS NOT NULL OR challenge.expires_at<=clock_timestamp()
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  OR NOT security.local_bootstrap_original_boot_active(control) OR NOT security.local_readiness_active() THEN
  RAISE EXCEPTION 'Original local bootstrap challenge refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('available',true,'expiresAt',floor(extract(epoch FROM challenge.expires_at)*1000)::bigint);
END $prepare$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('local_bootstrap_original_boot_active','local_bootstrap_source_active','auth_begin_purpose_capability',
  'auth_begin_purpose_capability_before_local_bootstrap','guard_local_bootstrap_prepare_commit','guard_local_bootstrap_producer_commit')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['local_bootstrap_challenges','local_bootstrap_producer_receipts']);
