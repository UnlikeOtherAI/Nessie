-- Inbound counters are deployment metadata. The API keeps its genuine original
-- BOOT privately; neither a caller-selected rule nor a Team tuple grants access.
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_request_rate_limit_owner') THEN
  CREATE ROLE nessie_request_rate_limit_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_request_rate_limit_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe request-counter owner'; END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_request_rate_limit_owner;
GRANT EXECUTE ON FUNCTION security.require_control(jsonb,text,text),security.current_control(),
 security.dispatch_exact_input(jsonb,text[]) TO nessie_request_rate_limit_owner;

CREATE FUNCTION security.request_rate_limit_boot_active() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $boot$
DECLARE control jsonb:=security.current_control();boot security.worker_boot_receipts;
BEGIN
 IF control IS NULL OR control->>'kind' IS DISTINCT FROM 'worker_boot'
  OR control->>'issuerId' IS DISTINCT FROM 'dispatch'
  OR control->>'operation' NOT IN ('auth_count_request_rate_limit','auth_read_request_rate_limit_windows')
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN false; END IF;
 SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE b.id=(control->>'authorityRef')::uuid AND b.generation::text=control->>'authorityFence'
   AND b.boot_digest=control->>'evidenceDigest'
   AND b.worker_identity_digest=encode(public.digest(control->>'principalId','sha256'),'hex')
   AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp() FOR SHARE OF b;
 RETURN boot.id IS NOT NULL AND boot.expires_at>clock_timestamp();
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $boot$;
ALTER FUNCTION security.request_rate_limit_boot_active() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.request_rate_limit_boot_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.request_rate_limit_boot_active() TO nessie_request_rate_limit_owner;

GRANT SELECT(id,bucket,key_hash,window_start,count,updated_at),INSERT,DELETE,
 UPDATE(count,updated_at) ON public.rate_limit_buckets TO nessie_request_rate_limit_owner;
CREATE POLICY fixed_request_counter ON public.rate_limit_buckets TO nessie_request_rate_limit_owner
 USING(security.request_rate_limit_boot_active()) WITH CHECK(security.request_rate_limit_boot_active());

CREATE FUNCTION security.request_rate_limit_rules() RETURNS TABLE(bucket text,max_hits integer,window_ms integer)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $rules$
 VALUES
    ('auth.login.ip',10,600000),
    ('auth.login.account',5,600000),
    ('auth.refresh.ip',30,600000),
    ('auth.refresh.account',20,600000),
    ('auth.bootstrap.ip',10,600000),
    ('mcp.oauth.ip',20,600000),
    ('mcp.secret_write.ip',20,600000),
    ('mcp.secret_write.account',10,600000),
    ('executor.daemon.ip',60,600000),
    ('auth.step_up.ip',10,600000),
    ('auth.step_up.account',5,600000),
    ('model_subscription.device.ip',240,600000),
    ('model_subscription.device.account',120,600000),
    ('voice.transcription.ip',30,600000),
    ('voice.transcription.account',20,600000),
    ('auth.sso_authorize.ip',20,600000),
    ('api.thread_message.ip',60,60000),
    ('api.mailbox_discover.ip',30,60000),
    ('api.agent_write.ip',60,60000),
    ('auth.me.ip',600,60000),
    ('auth.landing_teams.ip',120,60000),
    ('api.hosts_team.ip',60,60000),
    ('trigger.webhook.ip',120,60000),
    ('comms.webhook.ip',600,60000),
    ('board_source.webhook.ip',600,60000),
    ('agent_email.inbound.ip',600,60000),
    ('executor.daemon_session.ip',6000,60000),
    ('executor.attachment.ip',120,60000),
    ('api.public.ip',1200,60000)
$rules$;
ALTER FUNCTION security.request_rate_limit_rules() OWNER TO nessie_request_rate_limit_owner;
REVOKE ALL ON FUNCTION security.request_rate_limit_rules() FROM PUBLIC;

CREATE FUNCTION security.auth_count_request_rate_limit(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $count$
DECLARE control jsonb:=security.require_control(input,'auth_count_request_rate_limit','nessie_auth_control');
 rule record;clock_ms bigint;window_ms bigint;hits integer;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['bucket','keyHash']);
 IF jsonb_typeof(input->'bucket') IS DISTINCT FROM 'string'
  OR jsonb_typeof(input->'keyHash') IS DISTINCT FROM 'string'
  OR input->>'keyHash' !~ '^[0-9a-f]{64}$' OR NOT security.request_rate_limit_boot_active() THEN
  RAISE EXCEPTION 'Request counter refused' USING ERRCODE='42501'; END IF;
 SELECT r.* INTO rule FROM security.request_rate_limit_rules() r WHERE r.bucket=input->>'bucket';
 IF rule.bucket IS NULL THEN RAISE EXCEPTION 'Request counter refused' USING ERRCODE='42501'; END IF;
 clock_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 window_ms:=(clock_ms/rule.window_ms)*rule.window_ms;
 INSERT INTO public.rate_limit_buckets(id,bucket,key_hash,window_start,count,updated_at)
  VALUES(gen_random_uuid(),rule.bucket,input->>'keyHash',to_timestamp(window_ms/1000.0),1,clock_timestamp())
 ON CONFLICT(bucket,key_hash,window_start) DO UPDATE
  SET count=least(public.rate_limit_buckets.count::bigint+1,2147483647)::integer,updated_at=clock_timestamp()
 RETURNING count INTO hits;
 -- Only this compiled bucket's old windows are erased, bounded on every call.
 DELETE FROM public.rate_limit_buckets b WHERE b.id IN (SELECT old.id FROM public.rate_limit_buckets old
  WHERE old.bucket=rule.bucket AND old.window_start<to_timestamp(window_ms/1000.0)
  ORDER BY old.window_start,old.id LIMIT 100 FOR UPDATE SKIP LOCKED);
 -- The row/advisory locks above may outlive the original cap or BOOT.
 IF NOT security.request_rate_limit_boot_active() THEN
  RAISE EXCEPTION 'Original request-counter authority expired' USING ERRCODE='42501'; END IF;
 clock_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF (clock_ms/rule.window_ms)*rule.window_ms<>window_ms THEN
  RAISE EXCEPTION 'Original request-counter window ended' USING ERRCODE='40001'; END IF;
 RETURN jsonb_build_object('count',hits,'limit',rule.max_hits,'windowMs',rule.window_ms,
  'limited',hits>rule.max_hits,
  'retryAfterSeconds',greatest(1,ceil((window_ms+rule.window_ms-clock_ms)/1000.0)::integer));
END $count$;
ALTER FUNCTION security.auth_count_request_rate_limit(jsonb) OWNER TO nessie_request_rate_limit_owner;
REVOKE ALL ON FUNCTION security.auth_count_request_rate_limit(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_count_request_rate_limit(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_read_request_rate_limit_windows(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $summary$
DECLARE control jsonb:=security.require_control(input,'auth_read_request_rate_limit_windows','nessie_auth_control');
 result jsonb;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY[]::text[]);
 IF NOT security.request_rate_limit_boot_active() THEN
  RAISE EXCEPTION 'Request window summary refused' USING ERRCODE='42501'; END IF;
 WITH clock AS MATERIALIZED(SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms),
 windows AS (SELECT r.bucket,r.max_hits,r.window_ms,(c.now_ms/r.window_ms)*r.window_ms AS window_start
  FROM security.request_rate_limit_rules() r CROSS JOIN clock c),
 totals AS (SELECT w.bucket,w.max_hits,w.window_ms,w.window_start,count(b.id) AS identities,
  COALESCE(sum(b.count),0) AS hits,COALESCE(max(b.count),0) AS max_count,
  count(b.id) FILTER(WHERE b.count>w.max_hits) AS limited_identities
  FROM windows w LEFT JOIN public.rate_limit_buckets b
   ON b.bucket=w.bucket AND b.window_start=to_timestamp(w.window_start/1000.0)
  GROUP BY w.bucket,w.max_hits,w.window_ms,w.window_start)
 SELECT jsonb_agg(jsonb_build_object('bucket',t.bucket,'limit',t.max_hits,'windowMs',t.window_ms,
  'windowStartMs',t.window_start,'identities',t.identities,'hits',t.hits,'maxCount',t.max_count,
  'limitedIdentities',t.limited_identities) ORDER BY t.bucket) INTO result FROM totals t;
 IF NOT security.request_rate_limit_boot_active() THEN
  RAISE EXCEPTION 'Original request summary expired' USING ERRCODE='42501'; END IF;
 RETURN result;
END $summary$;
ALTER FUNCTION security.auth_read_request_rate_limit_windows(jsonb) OWNER TO nessie_request_rate_limit_owner;
REVOKE ALL ON FUNCTION security.auth_read_request_rate_limit_windows(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_read_request_rate_limit_windows(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('request_rate_limit_boot_active','request_rate_limit_rules','auth_count_request_rate_limit',
  'auth_read_request_rate_limit_windows','require_control','current_control','dispatch_exact_input')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['rate_limit_buckets']);
