-- First-owner initialization does not borrow the migration inventory reader.
-- Every post-seal origin mutation participates in the same initialization lock.
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_local_bootstrap_origin_owner') THEN
  CREATE ROLE nessie_local_bootstrap_origin_owner NOLOGIN NOSUPERUSER NOBYPASSRLS
   NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_local_bootstrap_origin_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe bootstrap metadata owner'; END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_local_bootstrap_origin_owner;
GRANT EXECUTE ON FUNCTION security.current_control(),security.local_identity_enabled(),
 security.local_bootstrap_original_boot_active(jsonb),security.request_rate_limit_boot_active()
 TO nessie_local_bootstrap_origin_owner;
GRANT EXECUTE ON FUNCTION security.local_identity_enabled() TO nessie_data_owner;
GRANT SELECT ON security.local_installation_readiness,security.local_bootstrap_challenges,
 security.local_bootstrap_producer_receipts TO nessie_local_bootstrap_origin_owner;
GRANT UPDATE(invalidated_at) ON security.local_installation_readiness TO nessie_local_bootstrap_origin_owner;
CREATE POLICY bootstrap_origin_readiness ON security.local_installation_readiness
 TO nessie_local_bootstrap_origin_owner USING(true) WITH CHECK(true);
CREATE POLICY bootstrap_origin_challenge ON security.local_bootstrap_challenges
 FOR SELECT TO nessie_local_bootstrap_origin_owner USING(true);
CREATE POLICY bootstrap_origin_preparation ON security.local_bootstrap_producer_receipts
 FOR SELECT TO nessie_local_bootstrap_origin_owner USING(true);
ALTER TABLE security.local_bootstrap_challenges ADD COLUMN consuming_frame_digest text
 CHECK(consuming_frame_digest IS NULL OR consuming_frame_digest~'^[0-9a-f]{64}$');

CREATE TABLE security.local_bootstrap_counter_origins (
 nonce uuid NOT NULL REFERENCES security.control_use_receipts(nonce), counter_id uuid NOT NULL,
 mutation text NOT NULL CHECK(mutation IN ('INSERT','UPDATE','DELETE')),
 bucket text NOT NULL CHECK(bucket IN ('api.public.ip','auth.me.ip','auth.bootstrap.ip')),
 key_hash text NOT NULL CHECK(key_hash~'^[0-9a-f]{64}$'), window_start timestamptz NOT NULL,
 hits integer NOT NULL CHECK(hits>0), original_control jsonb NOT NULL,
 frame_digest text NOT NULL CHECK(frame_digest~'^[0-9a-f]{64}$'), backend_pid integer NOT NULL,full_xid text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(nonce,counter_id,mutation)
);
CREATE TABLE security.local_bootstrap_boot_origins (
 nonce uuid NOT NULL REFERENCES security.control_use_receipts(nonce), boot_id uuid NOT NULL,
 mutation text NOT NULL CHECK(mutation IN ('INSERT','UPDATE')), operation text NOT NULL
  CHECK(operation IN ('dispatch_register_worker_boot','dispatch_heartbeat_worker_boot')),
 original_control jsonb NOT NULL, frame_digest text NOT NULL CHECK(frame_digest~'^[0-9a-f]{64}$'),
 backend_pid integer NOT NULL,full_xid text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(nonce,boot_id,mutation)
);
DO $tables$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['local_bootstrap_counter_origins','local_bootstrap_boot_origins'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',name);
  EXECUTE format('CREATE POLICY migration_only ON security.%I TO %I USING(true) WITH CHECK(true)',name,current_user);
  EXECUTE format('GRANT SELECT,INSERT ON security.%I TO nessie_local_bootstrap_origin_owner',name);
  EXECUTE format('GRANT SELECT ON security.%I TO nessie_auth_broker_owner',name);
  EXECUTE format('CREATE POLICY private_bootstrap_origin ON security.%I TO nessie_local_bootstrap_origin_owner
   USING(true) WITH CHECK(true)',name);
  EXECUTE format('CREATE POLICY fixed_bootstrap_origin_reader ON security.%I FOR SELECT TO nessie_auth_broker_owner
   USING(true)',name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',name,'table','I');
 END LOOP;
END $tables$;

-- Verify the original signed seal even during its same-xid consumption.
CREATE FUNCTION security.local_bootstrap_consumption_readiness_active() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $seal$
DECLARE r security.local_installation_readiness; c security.local_bootstrap_challenges; key bytea;
BEGIN
 SELECT * INTO r FROM security.local_installation_readiness WHERE singleton;
 IF r.id IS NULL OR r.invalidated_at IS NOT NULL OR NOT security.local_identity_enabled()
  OR r.source_manifest_digest IS DISTINCT FROM security.local_installation_manifest_digest()
  OR NOT EXISTS(SELECT 1 FROM security.scope_deployments d WHERE d.singleton AND d.active
   AND d.audience=r.deployment_audience AND d.generation=r.deployment_generation
   AND d.database_name=current_database() AND d.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()))
  THEN RETURN false; END IF;
 IF r.consumed_at IS NOT NULL THEN
  SELECT * INTO c FROM security.local_bootstrap_challenges WHERE readiness_id=r.id
   AND consumed_at=r.consumed_at AND backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text
   AND consuming_control=security.current_control() AND user_inserted AND organization_inserted
   AND team_inserted AND genesis_installed AND new_user_id=r.created_user_id
   AND new_organization_id=r.created_organization_id AND new_team_id=r.created_team_id
   AND new_session_id=r.created_session_id;
  IF c.id IS NULL THEN RETURN false; END IF;
 END IF;
 SELECT key_material INTO key FROM security.scope_signing_keys k WHERE k.key_id=r.key_id
  AND k.revoked_at IS NULL AND k.not_before<=clock_timestamp() AND k.expires_at>clock_timestamp();
 RETURN key IS NOT NULL AND r.receipt_signature=encode(public.hmac(
  convert_to(security.local_readiness_payload(r),'UTF8'),key,'sha256'),'hex');
END $seal$;
ALTER FUNCTION security.local_bootstrap_consumption_readiness_active() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.local_bootstrap_consumption_readiness_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_consumption_readiness_active() TO nessie_auth_broker_owner;

CREATE FUNCTION security.local_bootstrap_current_source_active() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE c security.local_bootstrap_challenges; control jsonb:=security.current_control();
BEGIN
 IF control IS NULL OR control->>'operation' IS DISTINCT FROM 'auth_bootstrap_local_install'
  OR control->>'kind' IS DISTINCT FROM 'local_install' OR control->>'issuerId' IS DISTINCT FROM 'nessie.local.bootstrap.v1'
  OR control->>'principalId' IS NOT NULL OR control->>'organizationId' IS NOT NULL OR control->>'teamId' IS NOT NULL
  OR control->>'subjectVersion' IS NOT NULL OR control->>'uoaSubject' IS NOT NULL
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN false; END IF;
 SELECT * INTO c FROM security.local_bootstrap_challenges WHERE use_nonce::text=control->>'nonce'
  AND consuming_control=control AND token_digest=control->>'evidenceDigest'
  AND backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text
  AND consuming_frame_digest=encode(public.digest(current_setting('nessie.control_assertion',true),'sha256'),'hex');
 RETURN c.id IS NOT NULL AND c.expires_at>clock_timestamp()
  AND c.issuing_boot_id::text=c.original_boot_control->>'authorityRef'
  AND c.issuing_boot_generation::text=c.original_boot_control->>'authorityFence'
  AND security.local_bootstrap_original_boot_active(c.original_boot_control)
  AND security.local_bootstrap_consumption_readiness_active();
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $source$;
ALTER FUNCTION security.local_bootstrap_current_source_active() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_current_source_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_current_source_active()
 TO nessie_data_owner,nessie_local_bootstrap_origin_owner;

-- These six initial states follow the immutable sequence producers. A changed
-- value/cache/definition or a new sequence cannot be adopted as pristine.
CREATE FUNCTION security.local_bootstrap_sequence_definitions_current() RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $sequences$
 SELECT security.local_identity_enabled()
  AND (SELECT count(*)=6
   FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public')
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind='S' AND c.relname NOT IN
    ('platform_news_publication_version_seq','realtime_events_id_seq','run_document_chunks_id_seq',
     'run_thinking_chunks_id_seq','run_thread_pending_messages_seq_seq','thread_stream_events_id_seq'))
  AND NOT EXISTS(SELECT 1 FROM (VALUES
   ('platform_news_publication_version_seq','integer'::regtype,2147483647::bigint,NULL::regclass,NULL::name),
   ('realtime_events_id_seq','bigint'::regtype,9223372036854775807::bigint,'public.realtime_events'::regclass,'id'::name),
   ('run_document_chunks_id_seq','bigint'::regtype,9223372036854775807::bigint,'public.run_document_chunks'::regclass,'id'::name),
   ('run_thinking_chunks_id_seq','bigint'::regtype,9223372036854775807::bigint,'public.run_thinking_chunks'::regclass,'id'::name),
   ('run_thread_pending_messages_seq_seq','bigint'::regtype,9223372036854775807::bigint,'public.run_thread_pending_messages'::regclass,'seq'::name),
   ('thread_stream_events_id_seq','bigint'::regtype,9223372036854775807::bigint,'public.thread_stream_events'::regclass,'id'::name)
  ) expected(name,type_id,max_value,owned_table,owned_column)
   LEFT JOIN pg_class c ON c.relname=expected.name AND c.relnamespace='public'::regnamespace AND c.relkind='S'
   LEFT JOIN pg_sequence s ON s.seqrelid=c.oid
   WHERE c.oid IS NULL OR c.relowner IS DISTINCT FROM 'nessie_data_owner'::regrole
    OR s.seqtypid IS DISTINCT FROM expected.type_id OR s.seqstart IS DISTINCT FROM 1 OR s.seqincrement IS DISTINCT FROM 1
    OR s.seqcache IS DISTINCT FROM 1 OR s.seqmin IS DISTINCT FROM 1 OR s.seqmax IS DISTINCT FROM expected.max_value
    OR s.seqcycle IS DISTINCT FROM false
    OR (SELECT count(*) FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid
     AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i'))<>CASE WHEN expected.owned_table IS NULL THEN 0 ELSE 1 END
    OR (expected.owned_table IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_attribute a
     ON a.attrelid=d.refobjid AND a.attnum=d.refobjsubid WHERE d.classid='pg_class'::regclass AND d.objid=c.oid
      AND d.refclassid='pg_class'::regclass AND d.deptype='a' AND d.refobjid=expected.owned_table
      AND a.attname=expected.owned_column)))
$sequences$;
ALTER FUNCTION security.local_bootstrap_sequence_definitions_current() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_sequence_definitions_current() FROM PUBLIC;

CREATE FUNCTION security.local_bootstrap_sequences_pristine() RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $sequences$
 SELECT security.local_bootstrap_sequence_definitions_current()
  AND (SELECT last_value=1 AND NOT is_called FROM public.platform_news_publication_version_seq)
  AND (SELECT last_value=1 AND NOT is_called FROM public.realtime_events_id_seq)
  AND (SELECT last_value=1 AND NOT is_called FROM public.run_document_chunks_id_seq)
  AND (SELECT last_value=1 AND NOT is_called FROM public.run_thinking_chunks_id_seq)
  AND (SELECT last_value=1 AND NOT is_called FROM public.run_thread_pending_messages_seq_seq)
  AND (SELECT last_value=1 AND NOT is_called FROM public.thread_stream_events_id_seq)
$sequences$;
ALTER FUNCTION security.local_bootstrap_sequences_pristine() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_sequences_pristine() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_sequences_pristine() TO nessie_auth_broker_owner;

-- OWNED BY requires the sequence and table to retain their common owner. This
-- non-public, selector-free exception performs only the six same-CACHE1 locks.
CREATE FUNCTION security.lock_original_local_bootstrap_sequences() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $lock$
BEGIN
 IF NOT security.local_bootstrap_current_source_active() OR NOT security.local_bootstrap_sequence_definitions_current() THEN
  RAISE EXCEPTION 'Original bootstrap sequence source refused' USING ERRCODE='42501'; END IF;
 ALTER SEQUENCE public.platform_news_publication_version_seq CACHE 1;
 IF NOT security.local_bootstrap_current_source_active() THEN RAISE EXCEPTION 'Original bootstrap source retired' USING ERRCODE='42501'; END IF;
 ALTER SEQUENCE public.realtime_events_id_seq CACHE 1;
 IF NOT security.local_bootstrap_current_source_active() THEN RAISE EXCEPTION 'Original bootstrap source retired' USING ERRCODE='42501'; END IF;
 ALTER SEQUENCE public.run_document_chunks_id_seq CACHE 1;
 IF NOT security.local_bootstrap_current_source_active() THEN RAISE EXCEPTION 'Original bootstrap source retired' USING ERRCODE='42501'; END IF;
 ALTER SEQUENCE public.run_thinking_chunks_id_seq CACHE 1;
 IF NOT security.local_bootstrap_current_source_active() THEN RAISE EXCEPTION 'Original bootstrap source retired' USING ERRCODE='42501'; END IF;
 ALTER SEQUENCE public.run_thread_pending_messages_seq_seq CACHE 1;
 IF NOT security.local_bootstrap_current_source_active() THEN RAISE EXCEPTION 'Original bootstrap source retired' USING ERRCODE='42501'; END IF;
 ALTER SEQUENCE public.thread_stream_events_id_seq CACHE 1;
 IF NOT security.local_bootstrap_current_source_active() OR NOT security.local_bootstrap_sequences_pristine() THEN
  RAISE EXCEPTION 'Original bootstrap sequence state changed' USING ERRCODE='42501'; END IF;
END $lock$;
ALTER FUNCTION security.lock_original_local_bootstrap_sequences() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.lock_original_local_bootstrap_sequences() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_original_local_bootstrap_sequences() TO nessie_auth_broker_owner;

CREATE FUNCTION security.local_bootstrap_birth_row_permitted(relation text,mutation text,row_data jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $birth$
DECLARE c security.local_bootstrap_challenges;
BEGIN
 IF mutation<>'INSERT' OR NOT security.local_bootstrap_current_source_active() THEN RETURN false; END IF;
 SELECT * INTO c FROM security.local_bootstrap_challenges WHERE use_nonce::text=security.current_control()->>'nonce'
  AND backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text;
 RETURN CASE relation
  WHEN 'users' THEN row_data->>'id'=c.new_user_id::text AND row_data->>'uoa_sub' IS NULL
  WHEN 'organizations' THEN row_data->>'id'=c.new_organization_id::text AND row_data->>'external_org_id' IS NULL
  WHEN 'teams' THEN row_data->>'id'=c.new_team_id::text AND row_data->>'organization_id'=c.new_organization_id::text
   AND row_data->>'external_org_id' IS NULL AND row_data->>'external_team_id' IS NULL AND row_data->>'system_managed'='false'
  WHEN 'organization_members' THEN row_data->>'organization_id'=c.new_organization_id::text
   AND row_data->>'user_id'=c.new_user_id::text AND row_data->>'role'='owner'
  WHEN 'team_members' THEN row_data->>'team_id'=c.new_team_id::text AND row_data->>'user_id'=c.new_user_id::text AND row_data->>'role'='admin'
  WHEN 'auth_sessions' THEN row_data->>'id'=c.new_session_id::text AND row_data->>'user_id'=c.new_user_id::text
   AND row_data->>'selected_organization_id'=c.new_organization_id::text AND row_data->>'selected_team_id'=c.new_team_id::text
   AND row_data->>'scope_generation'='0' AND row_data->>'revoked_at' IS NULL
  WHEN 'session_authority_bindings' THEN row_data->>'session_id'=c.new_session_id::text AND row_data->>'scope_generation'='0'
   AND row_data->>'principal_id'=c.new_user_id::text AND row_data->>'organization_id'=c.new_organization_id::text
   AND row_data->>'team_id'=c.new_team_id::text AND row_data->>'uoa_subject' IS NULL
  WHEN 'local_login_routes' THEN row_data->>'principal_id'=c.new_user_id::text AND row_data->>'source_receipt_id'=c.id::text
   AND row_data->>'organization_id'=c.new_organization_id::text AND row_data->>'team_id'=c.new_team_id::text
   AND row_data->>'source_kind'='original_bootstrap'
  WHEN 'local_bootstrap_birth_receipts' THEN row_data->>'challenge_id'=c.id::text
   AND row_data->>'control_nonce'=c.use_nonce::text AND row_data->>'backend_pid'=pg_backend_pid()::text
   AND row_data->>'full_xid'=pg_current_xact_id()::text
   AND CASE row_data->>'row_kind' WHEN 'user' THEN row_data->>'object_id'=c.new_user_id::text
    WHEN 'organization' THEN row_data->>'object_id'=c.new_organization_id::text
    WHEN 'team' THEN row_data->>'object_id'=c.new_team_id::text ELSE false END
  WHEN 'audit_v2_anchors' THEN row_data->>'organization_id'=c.new_organization_id::text
   AND row_data->>'team_id'=c.new_team_id::text AND row_data->>'chain_version'='2' AND c.team_inserted AND NOT c.genesis_installed
  ELSE false END;
END $birth$;
ALTER FUNCTION security.local_bootstrap_birth_row_permitted(text,text,jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.local_bootstrap_birth_row_permitted(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_birth_row_permitted(text,text,jsonb) TO nessie_local_bootstrap_origin_owner;

-- Triggers inspect only the row currently being mutated, never global content.
CREATE FUNCTION security.guard_local_bootstrap_origin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $origin$
DECLARE readiness security.local_installation_readiness; control jsonb; candidate jsonb; allowed boolean:=false;
BEGIN
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton;
 IF readiness.id IS NULL OR readiness.consumed_at IS NOT NULL THEN RETURN COALESCE(NEW,OLD); END IF;
 -- Permanent invalidation cannot be rearmed. Its seal remains immutable, but
 -- unrelated product/source writers must not retain a dead setup lock order.
 IF readiness.invalidated_at IS NOT NULL AND NOT
  (TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='local_installation_readiness') THEN RETURN COALESCE(NEW,OLD); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton FOR UPDATE;
 IF readiness.consumed_at IS NOT NULL THEN RETURN COALESCE(NEW,OLD); END IF;
 IF readiness.invalidated_at IS NOT NULL AND NOT
  (TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='local_installation_readiness') THEN RETURN COALESCE(NEW,OLD); END IF;
 control:=security.current_control(); candidate:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 IF TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='local_installation_readiness' THEN
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'invalidated_at')=(to_jsonb(OLD)-'invalidated_at')
   AND NEW.invalidated_at IS NOT NULL AND (OLD.invalidated_at IS NULL OR NEW.invalidated_at=OLD.invalidated_at)
   THEN RETURN NEW; END IF;
  IF TG_OP='DELETE' OR OLD.invalidated_at IS NOT NULL THEN
   RAISE EXCEPTION 'The original bootstrap seal cannot be rearmed' USING ERRCODE='42501'; END IF;
  allowed:=TG_OP='UPDATE' AND security.local_bootstrap_current_source_active();
  IF NOT COALESCE(allowed,false) THEN
   RAISE EXCEPTION 'The original bootstrap seal is immutable' USING ERRCODE='42501'; END IF;
 ELSIF TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='control_use_receipts' AND TG_OP='INSERT' THEN
  -- require_control installs its assertion only after this actual nonce INSERT.
  -- Its exact typed producer is therefore classified by the deferred trigger.
  RETURN NEW;
 ELSIF TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='worker_boot_receipts' AND TG_OP IN ('INSERT','UPDATE') THEN
  allowed:=control->>'operation' IN ('dispatch_register_worker_boot','dispatch_heartbeat_worker_boot')
   AND (control->>'expiresAt')::bigint>floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 ELSIF TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='local_bootstrap_challenges' THEN
  allowed:=TG_OP='INSERT' AND candidate->'original_boot_control'=control
   AND candidate->>'readiness_id'=readiness.id::text AND security.local_bootstrap_original_boot_active(control);
  IF TG_OP='UPDATE' THEN allowed:=control->>'operation'='auth_bootstrap_local_install'
   AND control->>'kind'='local_install' AND candidate->'consuming_control'=control
   AND candidate->>'token_digest'=control->>'evidenceDigest'
   AND candidate->>'backend_pid'=pg_backend_pid()::text AND candidate->>'full_xid'=pg_current_xact_id()::text; END IF;
 ELSIF TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME='local_bootstrap_producer_receipts' THEN
  allowed:=TG_OP='INSERT' AND candidate->'original_control'=control
   AND candidate->>'nonce'=control->>'nonce' AND security.local_bootstrap_original_boot_active(control);
 ELSIF TG_TABLE_SCHEMA='security' AND TG_TABLE_NAME IN ('local_bootstrap_counter_origins','local_bootstrap_boot_origins') THEN
  allowed:=TG_OP='INSERT' AND candidate->'original_control'=control
   AND candidate->>'nonce'=control->>'nonce' AND candidate->>'backend_pid'=pg_backend_pid()::text
   AND candidate->>'full_xid'=pg_current_xact_id()::text;
 ELSIF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='rate_limit_buckets' THEN
  allowed:=security.request_rate_limit_boot_active() AND candidate->>'bucket' IN
   ('api.public.ip','auth.me.ip','auth.bootstrap.ip');
 ELSE allowed:=security.local_bootstrap_birth_row_permitted(TG_TABLE_NAME,TG_OP,candidate);
 END IF;
 IF COALESCE(allowed,false) IS NOT TRUE THEN
  UPDATE security.local_installation_readiness SET invalidated_at=clock_timestamp()
   WHERE singleton AND invalidated_at IS NULL AND consumed_at IS NULL;
 END IF;
 RETURN COALESCE(NEW,OLD);
END $origin$;
ALTER FUNCTION security.guard_local_bootstrap_origin() OWNER TO nessie_local_bootstrap_origin_owner;
REVOKE ALL ON FUNCTION security.guard_local_bootstrap_origin() FROM PUBLIC;

-- Offline DDL follows the entire closed catalogue, including future origin
-- tables; unclassified/unguarded objects make consumption refuse, not disappear.
CREATE FUNCTION security.install_local_bootstrap_origin_guards() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $install$
DECLARE relation record;
BEGIN
 IF NOT security.local_identity_enabled() THEN RAISE EXCEPTION 'Explicit local installation required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 IF EXISTS(SELECT 1 FROM security.local_installation_readiness) THEN
  RAISE EXCEPTION 'The original seal is already installed' USING ERRCODE='42501'; END IF;
 FOR relation IN SELECT schema_name,object_name FROM security.protected_catalogue
  WHERE object_kind='table' AND schema_name IN ('public','security') ORDER BY schema_name,object_name LOOP
  EXECUTE format('CREATE OR REPLACE TRIGGER original_local_bootstrap_origin BEFORE INSERT OR UPDATE OR DELETE
   ON %I.%I FOR EACH ROW EXECUTE FUNCTION security.guard_local_bootstrap_origin()',relation.schema_name,relation.object_name);
  PERFORM security.record_table_contracts(relation.schema_name,ARRAY[relation.object_name]);
 END LOOP;
 IF NOT security.local_bootstrap_sequences_pristine() THEN
  RAISE EXCEPTION 'Sequence history cannot bootstrap' USING ERRCODE='42501'; END IF;
END $install$;
ALTER FUNCTION security.install_local_bootstrap_origin_guards() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.install_local_bootstrap_origin_guards() FROM PUBLIC;

CREATE FUNCTION security.local_bootstrap_origin_guards_complete() RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $coverage$
 SELECT NOT EXISTS(SELECT 1 FROM security.protected_catalogue p
  JOIN pg_namespace n ON n.nspname=p.schema_name JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=p.object_name
  WHERE p.object_kind='table' AND p.schema_name IN ('public','security') AND NOT EXISTS(
   SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='original_local_bootstrap_origin'
    AND t.tgfoid='security.guard_local_bootstrap_origin()'::regprocedure AND t.tgenabled='O' AND t.tgtype=31))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','security') AND c.relkind IN ('r','p') AND c.relname<>'_prisma_migrations'
    AND NOT EXISTS(SELECT 1 FROM security.protected_catalogue p WHERE p.schema_name=n.nspname
     AND p.object_name=c.relname AND p.object_kind='table'))
$coverage$;
ALTER FUNCTION security.local_bootstrap_origin_guards_complete() OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.local_bootstrap_origin_guards_complete() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_origin_guards_complete() TO nessie_auth_broker_owner,nessie_data_owner;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('local_bootstrap_consumption_readiness_active','local_bootstrap_current_source_active',
  'local_bootstrap_sequence_definitions_current','local_bootstrap_sequences_pristine',
  'lock_original_local_bootstrap_sequences','local_bootstrap_birth_row_permitted','guard_local_bootstrap_origin',
  'install_local_bootstrap_origin_guards','local_bootstrap_origin_guards_complete',
  'local_bootstrap_original_boot_active','request_rate_limit_boot_active','current_control','local_identity_enabled')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['local_installation_readiness','local_bootstrap_challenges',
 'local_bootstrap_producer_receipts','local_bootstrap_counter_origins','local_bootstrap_boot_origins']);
