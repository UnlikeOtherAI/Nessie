-- Setup counters and BOOT metadata retain their actual fixed producer. An
-- operation label or a control-wire digest alone never classifies an origin.
CREATE FUNCTION security.local_bootstrap_boot_origin_active(original jsonb,boot_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $boot$
DECLARE boot security.worker_boot_receipts; deployment security.scope_deployments;
BEGIN
 IF original IS NULL OR original->>'operation' NOT IN
  ('dispatch_register_worker_boot','dispatch_heartbeat_worker_boot')
  OR (original->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  THEN RETURN false; END IF;
 SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE b.id=boot_id AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp() FOR SHARE OF b;
 IF boot.id IS NULL THEN RETURN false; END IF;
 IF original->>'operation'='dispatch_register_worker_boot' THEN
  RETURN original->>'kind'='deployment_service' AND original->>'issuerId'='nessie.deployment.service.v1'
   AND original->>'principalId' IS NULL AND original->>'organizationId' IS NULL AND original->>'teamId' IS NULL
   AND original->>'evidenceDigest'=encode(public.digest(boot.deployment_audience,'sha256'),'hex');
 END IF;
 RETURN original->>'kind'='worker_boot' AND original->>'issuerId'='dispatch'
  AND original->>'authorityRef'=boot.id::text AND original->>'authorityFence'=boot.generation::text
  AND original->>'evidenceDigest'=boot.boot_digest
  AND encode(public.digest(original->>'principalId','sha256'),'hex')=boot.worker_identity_digest;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $boot$;
ALTER FUNCTION security.local_bootstrap_boot_origin_active(jsonb,uuid) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_boot_origin_active(jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_boot_origin_active(jsonb,uuid) TO nessie_local_bootstrap_origin_owner;

GRANT EXECUTE ON FUNCTION security.request_rate_limit_rules() TO nessie_local_bootstrap_origin_owner;
CREATE FUNCTION security.capture_local_bootstrap_metadata_origin(relation text,mutation text,row_data jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE control jsonb:=security.current_control(); readiness security.local_installation_readiness;
 source_digest text; window_ms integer; now_ms bigint; allowed boolean:=false;
BEGIN
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton;
 IF readiness.id IS NULL OR readiness.consumed_at IS NOT NULL OR readiness.invalidated_at IS NOT NULL THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton FOR UPDATE;
 IF readiness.consumed_at IS NOT NULL OR readiness.invalidated_at IS NOT NULL THEN RETURN; END IF;
 source_digest:=encode(public.digest(current_setting('nessie.control_assertion',true),'sha256'),'hex');
 IF relation='worker_boot_receipts' AND mutation IN ('INSERT','UPDATE')
  AND row_data->>'revoked_at' IS NULL AND security.local_bootstrap_boot_origin_active(control,(row_data->>'id')::uuid) THEN
  INSERT INTO security.local_bootstrap_boot_origins(nonce,boot_id,mutation,operation,original_control,
   frame_digest,backend_pid,full_xid)
  VALUES((control->>'nonce')::uuid,(row_data->>'id')::uuid,mutation,control->>'operation',control,
   source_digest,pg_backend_pid(),pg_current_xact_id()::text);
  allowed:=true;
 ELSIF relation='rate_limit_buckets' AND control->>'operation'='auth_count_request_rate_limit'
  AND row_data->>'bucket' IN ('api.public.ip','auth.me.ip','auth.bootstrap.ip')
  AND security.request_rate_limit_boot_active() THEN
  SELECT r.window_ms INTO window_ms FROM security.request_rate_limit_rules() r WHERE r.bucket=row_data->>'bucket';
  now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  IF mutation IN ('INSERT','UPDATE') THEN
   allowed:=control->>'inputDigest'=encode(public.digest(jsonb_build_object(
     'bucket',row_data->>'bucket','keyHash',row_data->>'key_hash')::text,'sha256'),'hex')
    AND (row_data->>'window_start')::timestamptz=to_timestamp(((now_ms/window_ms)*window_ms)/1000.0);
  ELSIF mutation='DELETE' THEN
   allowed:=(row_data->>'window_start')::timestamptz<to_timestamp(((now_ms/window_ms)*window_ms)/1000.0)
    AND EXISTS(SELECT 1 FROM security.local_bootstrap_counter_origins p
     WHERE p.counter_id=(row_data->>'id')::uuid AND p.bucket=row_data->>'bucket' AND p.key_hash=row_data->>'key_hash'
      AND p.window_start=(row_data->>'window_start')::timestamptz AND p.hits=(row_data->>'count')::integer
      AND p.mutation IN ('INSERT','UPDATE'));
  END IF;
  IF COALESCE(allowed,false) THEN
   INSERT INTO security.local_bootstrap_counter_origins(nonce,counter_id,mutation,bucket,key_hash,window_start,
    hits,original_control,frame_digest,backend_pid,full_xid)
   VALUES((control->>'nonce')::uuid,(row_data->>'id')::uuid,mutation,row_data->>'bucket',row_data->>'key_hash',
    (row_data->>'window_start')::timestamptz,(row_data->>'count')::integer,control,source_digest,pg_backend_pid(),pg_current_xact_id()::text);
  END IF;
 END IF;
 IF COALESCE(allowed,false) IS NOT TRUE THEN
  UPDATE security.local_installation_readiness SET invalidated_at=clock_timestamp()
   WHERE singleton AND consumed_at IS NULL AND invalidated_at IS NULL;
 END IF;
END $capture$;
ALTER FUNCTION security.capture_local_bootstrap_metadata_origin(text,text,jsonb) OWNER TO nessie_local_bootstrap_origin_owner;
REVOKE ALL ON FUNCTION security.capture_local_bootstrap_metadata_origin(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_local_bootstrap_metadata_origin(text,text,jsonb)
 TO nessie_dispatch_broker_owner,nessie_request_rate_limit_owner;

-- SECURITY INVOKER preserves the actual outer producer role. Offline writes,
-- even with copied JSON or the same operation name, cannot emit this receipt.
CREATE FUNCTION security.capture_fixed_local_bootstrap_metadata() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $producer$
BEGIN
 IF (TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='worker_boot_receipts' AND current_user='nessie_dispatch_broker_owner')
  OR (TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='rate_limit_buckets' AND current_user='nessie_request_rate_limit_owner') THEN
  PERFORM security.capture_local_bootstrap_metadata_origin(TG_TABLE_NAME,TG_OP,
   CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END);
 END IF;
 RETURN COALESCE(NEW,OLD);
END $producer$;
ALTER FUNCTION security.capture_fixed_local_bootstrap_metadata() OWNER TO nessie_local_bootstrap_origin_owner;
REVOKE ALL ON FUNCTION security.capture_fixed_local_bootstrap_metadata() FROM PUBLIC;
CREATE TRIGGER original_bootstrap_boot_metadata AFTER INSERT OR UPDATE ON security.worker_boot_receipts
 FOR EACH ROW EXECUTE FUNCTION security.capture_fixed_local_bootstrap_metadata();
CREATE TRIGGER original_bootstrap_counter_metadata AFTER INSERT OR UPDATE OR DELETE ON public.rate_limit_buckets
 FOR EACH ROW EXECUTE FUNCTION security.capture_fixed_local_bootstrap_metadata();

-- require_control emits the nonce before installing its verified frame. The
-- deferred classifier uses only the typed same-backend/xid actual producer.
CREATE FUNCTION security.guard_local_bootstrap_nonce_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE readiness security.local_installation_readiness; control jsonb:=security.current_control(); allowed boolean:=false;
BEGIN
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton;
 IF readiness.invalidated_at IS NOT NULL THEN RETURN NEW; END IF;
 IF readiness.id IS NULL OR readiness.consumed_at IS NOT NULL THEN
  IF readiness.consumed_at IS NULL OR NEW.operation<>'auth_bootstrap_local_install' THEN RETURN NEW; END IF;
  IF NOT security.local_bootstrap_current_source_active() THEN
   RAISE EXCEPTION 'Original first-owner source cannot commit' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton FOR UPDATE;
 IF readiness.invalidated_at IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.backend_pid=pg_backend_pid() AND NEW.full_xid=pg_current_xact_id()::text
  AND NEW.expires_at>clock_timestamp() AND NEW.frame_digest=encode(public.digest(
   current_setting('nessie.control_assertion',true),'sha256'),'hex')
  AND NEW.nonce::text=control->>'nonce' THEN
  CASE NEW.operation
   WHEN 'dispatch_register_worker_boot','dispatch_heartbeat_worker_boot' THEN
    allowed:=EXISTS(SELECT 1 FROM security.local_bootstrap_boot_origins p WHERE p.nonce=NEW.nonce
     AND p.frame_digest=NEW.frame_digest AND p.backend_pid=NEW.backend_pid AND p.full_xid=NEW.full_xid
     AND p.original_control=control AND security.local_bootstrap_boot_origin_active(p.original_control,p.boot_id));
   WHEN 'auth_count_request_rate_limit' THEN
    allowed:=security.request_rate_limit_boot_active() AND EXISTS(
     SELECT 1 FROM security.local_bootstrap_counter_origins p WHERE p.nonce=NEW.nonce
      AND p.mutation IN ('INSERT','UPDATE') AND p.frame_digest=NEW.frame_digest
      AND p.backend_pid=NEW.backend_pid AND p.full_xid=NEW.full_xid AND p.original_control=control
      AND control->>'inputDigest'=encode(public.digest(jsonb_build_object('bucket',p.bucket,'keyHash',p.key_hash)::text,'sha256'),'hex'));
   WHEN 'auth_begin_purpose_capability' THEN
    allowed:=EXISTS(SELECT 1 FROM security.local_bootstrap_producer_receipts p WHERE p.nonce=NEW.nonce
     AND p.frame_digest=NEW.frame_digest AND p.backend_pid=NEW.backend_pid AND p.full_xid=NEW.full_xid
     AND p.original_control=control AND security.local_bootstrap_original_boot_active(p.original_control));
   WHEN 'auth_bootstrap_local_install' THEN allowed:=security.local_bootstrap_current_source_active();
   ELSE allowed:=false;
  END CASE;
 END IF;
 IF COALESCE(allowed,false) IS NOT TRUE THEN
  UPDATE security.local_installation_readiness SET invalidated_at=clock_timestamp()
   WHERE singleton AND consumed_at IS NULL AND invalidated_at IS NULL;
 END IF;
 RETURN NEW;
END $commit$;
ALTER FUNCTION security.guard_local_bootstrap_nonce_commit() OWNER TO nessie_local_bootstrap_origin_owner;
REVOKE ALL ON FUNCTION security.guard_local_bootstrap_nonce_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_local_bootstrap_nonce_commit AFTER INSERT ON security.control_use_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.guard_local_bootstrap_nonce_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('local_bootstrap_boot_origin_active','capture_local_bootstrap_metadata_origin','capture_fixed_local_bootstrap_metadata',
  'guard_local_bootstrap_nonce_commit','request_rate_limit_rules')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['rate_limit_buckets']);
SELECT security.record_table_contracts('security',ARRAY['worker_boot_receipts','control_use_receipts']);
