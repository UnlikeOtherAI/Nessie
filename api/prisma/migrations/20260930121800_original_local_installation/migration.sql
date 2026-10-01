-- Explicit offline no-IdP readiness is separate from historical product ownership.
CREATE TABLE security.local_installation_readiness (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), id uuid NOT NULL UNIQUE,
 source_manifest_digest text NOT NULL CHECK(source_manifest_digest~'^[0-9a-f]{64}$'),
 empty_catalogue_digest text NOT NULL CHECK(empty_catalogue_digest~'^[0-9a-f]{64}$'),
 deployment_audience text NOT NULL, deployment_generation bigint NOT NULL,
 key_id text NOT NULL, receipt_signature text NOT NULL CHECK(receipt_signature~'^[0-9a-f]{64}$'),
 prepared_at timestamptz NOT NULL, invalidated_at timestamptz, consumed_at timestamptz,
 created_user_id uuid, created_organization_id uuid, created_team_id uuid, created_session_id uuid,
 CHECK((consumed_at IS NULL)=(created_user_id IS NULL)),
 CHECK((created_user_id IS NULL)=(created_organization_id IS NULL)),
 CHECK((created_user_id IS NULL)=(created_team_id IS NULL)),
 CHECK((created_user_id IS NULL)=(created_session_id IS NULL))
);
CREATE TABLE security.local_bootstrap_challenges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), readiness_id uuid NOT NULL,
 token_digest text NOT NULL UNIQUE CHECK(token_digest~'^[0-9a-f]{64}$'),
 issuing_boot_id uuid NOT NULL, issuing_boot_generation bigint NOT NULL, original_boot_control jsonb NOT NULL,
 prepared_backend_pid integer NOT NULL DEFAULT pg_backend_pid(), prepared_full_xid text NOT NULL DEFAULT pg_current_xact_id()::text,
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 consumed_at timestamptz, use_nonce uuid, consuming_control jsonb,
 new_user_id uuid, new_organization_id uuid, new_team_id uuid, new_session_id uuid,
 identity_digest text, user_agent_digest text, backend_pid integer, full_xid text,
 user_inserted boolean NOT NULL DEFAULT false, organization_inserted boolean NOT NULL DEFAULT false,
 team_inserted boolean NOT NULL DEFAULT false, genesis_installed boolean NOT NULL DEFAULT false,
 FOREIGN KEY(readiness_id) REFERENCES security.local_installation_readiness(id),
 FOREIGN KEY(issuing_boot_id) REFERENCES security.worker_boot_receipts(id),
 UNIQUE(issuing_boot_id,token_digest), CHECK(expires_at>created_at),
 CHECK((use_nonce IS NULL)=(consuming_control IS NULL)), CHECK((use_nonce IS NULL)=(new_user_id IS NULL)),
 CHECK((use_nonce IS NULL)=(new_organization_id IS NULL)), CHECK((use_nonce IS NULL)=(new_team_id IS NULL)),
 CHECK((use_nonce IS NULL)=(new_session_id IS NULL)), CHECK((use_nonce IS NULL)=(identity_digest IS NULL)),
 CHECK((use_nonce IS NULL)=(backend_pid IS NULL)), CHECK((use_nonce IS NULL)=(full_xid IS NULL))
);
CREATE TABLE security.local_login_routes (
 principal_id uuid PRIMARY KEY REFERENCES public.users(id), organization_id uuid NOT NULL, team_id uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('original_bootstrap','audited_local_assignment')),
 source_receipt_id uuid NOT NULL, source_digest text NOT NULL CHECK(source_digest~'^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id)
);
CREATE TABLE security.local_bootstrap_producer_receipts (
 nonce uuid PRIMARY KEY REFERENCES security.control_use_receipts(nonce), original_control jsonb NOT NULL,
 frame_digest text NOT NULL CHECK(frame_digest~'^[0-9a-f]{64}$'), backend_pid integer NOT NULL,
 full_xid text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $tables$ DECLARE table_name text; BEGIN
 FOREACH table_name IN ARRAY ARRAY['local_installation_readiness','local_bootstrap_challenges','local_login_routes',
  'local_bootstrap_producer_receipts'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('CREATE POLICY migration_only ON security.%I TO %I USING(true) WITH CHECK(true)',table_name,current_user);
  EXECUTE format('GRANT SELECT ON security.%I TO nessie_auth_broker_owner,nessie_scope_verifier',table_name);
  EXECUTE format('CREATE POLICY private_original_local_metadata ON security.%I TO nessie_auth_broker_owner,nessie_scope_verifier USING(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',table_name,'table','I');
 END LOOP;
END $tables$;
GRANT INSERT,UPDATE ON security.local_bootstrap_challenges TO nessie_auth_broker_owner;
GRANT UPDATE(invalidated_at,consumed_at,created_user_id,created_organization_id,created_team_id,created_session_id)
 ON security.local_installation_readiness TO nessie_auth_broker_owner;
GRANT INSERT ON security.local_login_routes TO nessie_auth_broker_owner;
GRANT INSERT ON security.local_bootstrap_producer_receipts TO nessie_auth_broker_owner;
CREATE POLICY fixed_original_boot_producer ON security.local_bootstrap_producer_receipts FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(original_control=security.current_control() AND original_control->>'kind'='worker_boot'
  AND original_control->>'operation'='auth_begin_purpose_capability' AND original_control->>'issuerId'='dispatch'
  AND nonce::text=original_control->>'nonce' AND backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text
  AND frame_digest=encode(public.digest(current_setting('nessie.control_assertion',true),'sha256'),'hex'));
CREATE POLICY fixed_original_local_challenge ON security.local_bootstrap_challenges FOR ALL TO nessie_auth_broker_owner
 USING(true) WITH CHECK(true);
CREATE POLICY fixed_original_local_readiness ON security.local_installation_readiness FOR UPDATE TO nessie_auth_broker_owner
 USING(true) WITH CHECK(true);
CREATE POLICY fixed_original_local_route ON security.local_login_routes FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_bootstrap_local_install'
  AND EXISTS(SELECT 1 FROM security.local_bootstrap_challenges c WHERE c.use_nonce::text=security.current_control()->>'nonce'
   AND c.backend_pid=pg_backend_pid() AND c.full_xid=pg_current_xact_id()::text
   AND c.new_user_id=principal_id AND c.new_organization_id=organization_id AND c.new_team_id=team_id
   AND c.user_inserted AND c.organization_inserted AND c.team_inserted AND c.genesis_installed));

CREATE FUNCTION security.local_readiness_payload(r security.local_installation_readiness) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $payload$
 SELECT jsonb_build_array('nessie.local.empty-install-readiness.v1',r.id,r.source_manifest_digest,r.empty_catalogue_digest,
  r.deployment_audience,r.deployment_generation,r.key_id,floor(extract(epoch FROM r.prepared_at)*1000000)::text)::text
$payload$;
ALTER FUNCTION security.local_readiness_payload(security.local_installation_readiness) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.local_readiness_payload(security.local_installation_readiness) FROM PUBLIC;

-- Only immutable bundled descriptor producers may classify the three sealed seeds.
-- Expected complete row hashes come from an independently replayed immutable
-- manifest, including the named Ledger/app-key/App Store/isolation corrections.
-- No runtime EXECUTE, current-row self-attestation or private catalogue selector.
CREATE FUNCTION security.install_fixed_local_seed_descriptors() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $seeds$
DECLARE source record; expected record; row public.mcp_catalog_entries; actual text; provenance text;
 source_digest text;
BEGIN
 IF NOT security.local_identity_enabled() THEN
  RAISE EXCEPTION 'Explicit no-IdP seed installation required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 FOR source IN SELECT * FROM (VALUES
  ('20260708161000_first_party_mcp_catalog_entries','697672fb5027834d36d529599ed13e69f4b4d53179612bf3f3d2dd322edb370f'),
  ('20260709121000_deepsignal_product','7046fecb93f1d33521d9440bdb0772195ef665a7cb53ba480f357a9ca8fdc5e1'),
  ('20260718120000_deepwater_via_ledger_mcp','80fbead0eb1d22cc93829295828d65d87f853cc7deaebddc2ec3d3e848864b3b'),
  ('20260718190000_ledger_identity_attribution','04fe22a08859bfdbc53ffeddcb2c86d6fad13e8144164293a4e04d2f1b0669f5'),
  ('20260719143000_deepwater_app_api_key_boundary','2b7d12a781d4cf7bd130d6f085c83f5ac4df80e74351ef2c704776242ebecde5'),
  ('20260719190000_deepsignal_app_api_key_boundary','0c3d6eb4752a52cb830f86e1e7b6aac615a08b096fee96910447146e7abac400'),
  ('20260829090000_mcp_app_store_catalogue','9d34f84553d8eadcbef1a5959080503a8d6781fde97a6d4f2a0d9e94eb691901'),
  ('20260930100100_canonical_team_ownership','1e508e5b36fa50036d04273d27e4f5f5fd2b53f6667df3268c02f407bba689f7'),
  ('20260930100300_force_team_isolation','7804c8d12d7976c7ef1c5a8e89f932248e2e3f3473c44528ce71cb214d036b5d'),
  ('20260930103400_private_mcp_original_audiences','1420094a0ba1ff597f0273bbe8e3728a2ed4b256bd0d2ba06a3512fe6183d2d7')
 ) AS fixed(name,digest) ORDER BY name LOOP
  PERFORM m.id FROM public._prisma_migrations m WHERE m.migration_name=source.name AND m.checksum=source.digest
   AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL AND m.applied_steps_count=1 FOR SHARE;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Exact immutable descriptor producer required' USING ERRCODE='42501'; END IF;
  source_digest:=COALESCE(source_digest,'')||source.name||':'||source.digest||E'\n';
 END LOOP;
 source_digest:=encode(public.digest('nessie.local.fixed-seed-source.v1:'||source_digest,'sha256'),'hex');
 FOR expected IN SELECT * FROM (VALUES
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d111'::uuid,'c9e1ce70dbe3b1ceffc1a4cafe35cdebd561d0aff5bdfb36da032d7c35893daf'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d112'::uuid,'cc2be7c4e988b642a9cb19a8887bd3c0005d26790139f0f45605893fa4fddb88'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d114'::uuid,'d7b7ed790e6c750f8e2d783414fb68ca8c96450615aeb9bdef909c0675bb9900')
 ) AS fixed(id,digest) ORDER BY id LOOP
  SELECT c.* INTO row FROM public.mcp_catalog_entries c WHERE c.id=expected.id FOR UPDATE;
  provenance:=encode(public.digest('nessie.local.fixed-seed-descriptor.v1:'||source_digest||':'||expected.digest,'sha256'),'hex');
  -- Normalize only this function's own prior classification for idempotency.
  -- Every transport, auth template, owner, curator and source field is compared.
  actual:=encode(public.digest(((to_jsonb(row)-ARRAY['created_at','updated_at'])||jsonb_build_object(
   'data_kind',NULL,'isolation_state','sealed','control_provenance_digest',NULL))::text,'sha256'),'hex');
  IF row.id IS NULL OR actual IS DISTINCT FROM expected.digest OR row.organization_id IS NOT NULL OR row.team_id IS NOT NULL
   OR row.owner_user_id IS NOT NULL OR row.visibility<>'public' OR row.status<>'published'
   OR ((row.data_kind IS NULL AND row.control_provenance_digest IS NULL AND row.isolation_state='sealed')
    OR (row.data_kind='PLATFORM_DESCRIPTOR' AND row.control_provenance_digest=provenance AND row.isolation_state='active')) IS NOT TRUE THEN
   RAISE EXCEPTION 'Bundled descriptor source mismatch' USING ERRCODE='42501'; END IF;
  UPDATE public.mcp_catalog_entries SET data_kind='PLATFORM_DESCRIPTOR',isolation_state='active',
   control_provenance_digest=provenance WHERE id=expected.id;
 END LOOP;
END $seeds$;
ALTER FUNCTION security.install_fixed_local_seed_descriptors() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.install_fixed_local_seed_descriptors() FROM PUBLIC;

-- Deployment-only seed metadata: fixed producer history and complete row bytes.
-- This does not classify or expose any caller-selected product or counter row.
CREATE FUNCTION security.verify_fixed_local_deployment_seeds() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $fixed$
DECLARE source record; expected record; row public.integrated_products; generation public.push_registration_generations;
BEGIN
 FOR source IN SELECT * FROM (VALUES
  ('20260708133000_integrated_products','4c87eca5d2a769dd7b2ae75dcf21b5b5e5dc4b0e47042fa9b33f9113eb8339e3'),
  ('20260708161000_first_party_mcp_catalog_entries','697672fb5027834d36d529599ed13e69f4b4d53179612bf3f3d2dd322edb370f'),
  ('20260709121000_deepsignal_product','7046fecb93f1d33521d9440bdb0772195ef665a7cb53ba480f357a9ca8fdc5e1'),
  ('20260718120000_deepwater_via_ledger_mcp','80fbead0eb1d22cc93829295828d65d87f853cc7deaebddc2ec3d3e848864b3b'),
  ('20260718190000_ledger_identity_attribution','04fe22a08859bfdbc53ffeddcb2c86d6fad13e8144164293a4e04d2f1b0669f5'),
  ('20260719143000_deepwater_app_api_key_boundary','2b7d12a781d4cf7bd130d6f085c83f5ac4df80e74351ef2c704776242ebecde5'),
  ('20260719190000_deepsignal_app_api_key_boundary','0c3d6eb4752a52cb830f86e1e7b6aac615a08b096fee96910447146e7abac400'),
  ('20260720234500_retire_deepwater_local_cost_mirror','d6b7f1e59c7e33c9b5d0615619942584411a223d3e7b8151f24223630dccb515'),
  ('20260722033000_nessie_account_link_product','d5a3956be293ba84da5c88b2a1451002381ed6b5fc5cc6af9277067b9daeba2f'),
  ('20260811143000_order_device_token_registrations','d0c37874b17698fb631e1863689edddeffb75e1b3896a8ba2f957d0dc79b18c4'),
  ('20260929100000_deep_crm_product','a83872c72719d2f7c13f1533470a5be48b41bef00d5aa7daae6442ba6d5731ec')
 ) AS fixed(name,digest) ORDER BY name LOOP
  PERFORM m.id FROM public._prisma_migrations m WHERE m.migration_name=source.name AND m.checksum=source.digest
   AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL AND m.applied_steps_count=1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fixed deployment seed producer required' USING ERRCODE='42501'; END IF;
 END LOOP;
 FOR expected IN SELECT * FROM (VALUES
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d100'::uuid,'895f87698c4c05af0dcccb251cf831cae5458cce59e32f0d747ab49338254da9'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d101'::uuid,'bbe74781e0ec755dd5f9574f34fe7ed161c85b740df3a0c1a1ee112e85f8a4fa'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d102'::uuid,'0bc9899d64bd1dd0d19c2df77b8f48aa7df3f868e191cc00ba4ff4989f8f3a32'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d103'::uuid,'b9e0c91a392788043deede33b29750e12f9defd2fc85bf0d74d8891941d614ce'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d104'::uuid,'d7308023a56352054e27936d61f672ebfc2bf20047440722b1ae0d282850685c'),
  ('8f3a5a00-0e64-4d10-a517-0d0b69c1d105'::uuid,'14bc838ce65eea961444bc985cfd3668ec248101428da4a4b4f463a3e6f88e74')
 ) AS fixed(id,digest) ORDER BY id LOOP
  SELECT p.* INTO row FROM public.integrated_products p WHERE p.id=expected.id FOR UPDATE;
  IF row.id IS NULL OR encode(public.digest((to_jsonb(row)-ARRAY['created_at','updated_at'])::text,'sha256'),'hex')
   IS DISTINCT FROM expected.digest THEN RAISE EXCEPTION 'Fixed product seed changed' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.integrated_products p WHERE p.id NOT IN (
  '8f3a5a00-0e64-4d10-a517-0d0b69c1d100'::uuid,'8f3a5a00-0e64-4d10-a517-0d0b69c1d101'::uuid,
  '8f3a5a00-0e64-4d10-a517-0d0b69c1d102'::uuid,'8f3a5a00-0e64-4d10-a517-0d0b69c1d103'::uuid,
  '8f3a5a00-0e64-4d10-a517-0d0b69c1d104'::uuid,'8f3a5a00-0e64-4d10-a517-0d0b69c1d105'::uuid)) THEN
  RAISE EXCEPTION 'Unexpected deployment product history' USING ERRCODE='42501'; END IF;
 SELECT * INTO generation FROM public.push_registration_generations WHERE id=1 FOR UPDATE;
 IF generation.id IS NULL OR generation.value<>0 OR EXISTS(SELECT 1 FROM public.push_registration_generations WHERE id<>1) THEN
  RAISE EXCEPTION 'Prior push registration history cannot bootstrap' USING ERRCODE='42501'; END IF;
END $fixed$;
ALTER FUNCTION security.verify_fixed_local_deployment_seeds() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.verify_fixed_local_deployment_seeds() FROM PUBLIC;

-- Catalogue-owned metadata digest; no serving output, selector or raw row grant.
CREATE FUNCTION security.local_installation_manifest_digest() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,security AS $manifest$
 SELECT encode(public.digest(string_agg(to_jsonb(c)::text,E'\n'
  ORDER BY c.schema_name,c.object_name,c.object_kind,c.signature),'sha256'),'hex') FROM security.protected_catalogue c
$manifest$;
ALTER FUNCTION security.local_installation_manifest_digest() OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.local_installation_manifest_digest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_installation_manifest_digest() TO nessie_scope_verifier,nessie_data_owner;

-- Migration-only inventory: no runtime/control EXECUTE grant, no counts or identity output.
CREATE FUNCTION security.install_empty_local_readiness(signing_key_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
DECLARE item record; occupied boolean; manifest text; empty_digest text; key security.scope_signing_keys;
 deployment security.scope_deployments; receipt security.local_installation_readiness;
BEGIN
 -- The serving checker deliberately rejects a migrator session that can read
 -- keys/history. Validate the exact registry here without impersonating it.
 IF NOT security.local_identity_enabled() OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=c.relname
   AND r.object_kind=CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END
  WHERE n.nspname IN ('public','security') AND c.relkind IN ('r','p','S','v','m','f') AND c.relname<>'_prisma_migrations'
   AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.table_contract_digest(c.oid)
    OR r.structure_digest IS DISTINCT FROM security.table_structure_digest(c.oid)
    OR (c.relkind IN ('r','p') AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity))))
  OR EXISTS(SELECT 1 FROM security.protected_catalogue r LEFT JOIN pg_namespace n ON n.nspname=r.schema_name
   LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=r.object_name
   WHERE r.object_kind IN ('table','sequence') AND c.oid IS NULL)
  OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=p.proname
    AND r.object_kind='function' AND r.signature=p.proargtypes::text
   WHERE n.nspname IN ('public','security') AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
    JOIN security.protected_catalogue x ON x.object_kind='extension' AND x.object_name=e.extname AND x.definition_digest=e.extversion
    WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
    AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.function_contract_digest(p.oid)
     OR r.privilege_digest IS DISTINCT FROM encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')))
  OR EXISTS(SELECT 1 FROM security.protected_catalogue r LEFT JOIN pg_namespace n ON n.nspname=r.schema_name
   LEFT JOIN pg_proc p ON p.pronamespace=n.oid AND p.proname=r.object_name AND p.proargtypes::text=r.signature
   WHERE r.object_kind='function' AND p.oid IS NULL)
  OR EXISTS(SELECT 1 FROM pg_extension e LEFT JOIN security.protected_catalogue r ON r.object_kind='extension'
   AND r.object_name=e.extname WHERE e.extname<>'plpgsql' AND (r.object_name IS NULL OR r.definition_digest<>e.extversion)) THEN
  RAISE EXCEPTION 'Explicit complete no-IdP installation required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 -- Lock the complete registered public catalogue before inspecting emptiness.
 FOR item IN SELECT c.object_name FROM security.protected_catalogue c
  WHERE c.schema_name='public' AND c.object_kind='table' AND c.object_name<>'_prisma_migrations' ORDER BY c.object_name LOOP
  EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE',item.object_name);
 END LOOP;
 -- Every private original-human/credential/job/audit origin must be absent.
 -- Only fixed installation metadata and the actual BOOT-only producers below
 -- are allowed; an opaque generic control wire digest proves no source kind.
 FOR item IN SELECT c.object_name FROM security.protected_catalogue c
  WHERE c.schema_name='security' AND c.object_kind='table' ORDER BY c.object_name LOOP
  EXECUTE format('LOCK TABLE security.%I IN SHARE ROW EXCLUSIVE MODE',item.object_name);
 END LOOP;
 FOR item IN SELECT c.object_name FROM security.protected_catalogue c
  WHERE c.schema_name='security' AND c.object_kind='table' AND c.object_name NOT IN
   ('protected_catalogue','authentication_installation','scope_deployments','scope_signing_keys',
    'worker_boot_receipts','control_use_receipts','local_bootstrap_producer_receipts') ORDER BY c.object_name LOOP
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM security.%I)',item.object_name) INTO occupied;
  IF occupied THEN RAISE EXCEPTION 'Original private history cannot bootstrap' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM security.worker_boot_receipts b WHERE b.revoked_at IS NOT NULL OR b.expires_at<=clock_timestamp()
  OR NOT EXISTS(SELECT 1 FROM security.scope_deployments d WHERE d.singleton AND d.active
   AND d.audience=b.deployment_audience AND d.generation=b.generation))
  OR EXISTS(SELECT 1 FROM security.control_use_receipts u WHERE u.operation NOT IN
   ('dispatch_register_worker_boot','dispatch_heartbeat_worker_boot') AND NOT EXISTS(
    SELECT 1 FROM security.local_bootstrap_producer_receipts p WHERE p.nonce=u.nonce
     AND u.operation='auth_begin_purpose_capability' AND p.frame_digest=u.frame_digest
     AND p.backend_pid=u.backend_pid AND p.full_xid=u.full_xid
     AND security.local_bootstrap_original_boot_active(p.original_control)))
  OR EXISTS(SELECT 1 FROM security.local_bootstrap_producer_receipts p
   WHERE NOT security.local_bootstrap_original_boot_active(p.original_control)) THEN
  RAISE EXCEPTION 'Only original deployment BOOT metadata can precede setup' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM security.local_installation_readiness) THEN
  RAISE EXCEPTION 'Local readiness is already sealed' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.users) OR EXISTS(SELECT 1 FROM public.organizations) OR EXISTS(SELECT 1 FROM public.teams)
  OR EXISTS(SELECT 1 FROM public.organization_members) OR EXISTS(SELECT 1 FROM public.team_members)
  OR EXISTS(SELECT 1 FROM public.auth_sessions) OR EXISTS(SELECT 1 FROM public.refresh_tokens)
  OR EXISTS(SELECT 1 FROM public.uoa_session_credentials) THEN
  RAISE EXCEPTION 'Historical identity or structure cannot bootstrap' USING ERRCODE='42501'; END IF;
 -- Recheck the fixed producer after catalogue/table locks. No other descriptor
 -- flags, vault, queue, deployment history or retired share rows imply emptiness.
 IF EXISTS(SELECT 1 FROM public.mcp_catalog_entries r WHERE r.id IN (
   '8f3a5a00-0e64-4d10-a517-0d0b69c1d111'::uuid,'8f3a5a00-0e64-4d10-a517-0d0b69c1d112'::uuid,
   '8f3a5a00-0e64-4d10-a517-0d0b69c1d114'::uuid)
  AND (r.data_kind IS DISTINCT FROM 'PLATFORM_DESCRIPTOR' OR r.isolation_state IS DISTINCT FROM 'active'
   OR r.control_provenance_digest IS NULL)) THEN
  RAISE EXCEPTION 'Fixed descriptors require offline attestation first' USING ERRCODE='42501'; END IF;
 PERFORM security.install_fixed_local_seed_descriptors();
 PERFORM security.verify_fixed_local_deployment_seeds();
 FOR item IN SELECT c.object_name FROM security.protected_catalogue c
  WHERE c.schema_name='public' AND c.object_kind='table' AND c.object_name<>'_prisma_migrations' ORDER BY c.object_name LOOP
  IF item.object_name IN ('integrated_products','push_registration_generations') THEN
   CONTINUE; -- Only the exact source-verified rows above; never a class exemption.
  ELSIF item.object_name<>'mcp_catalog_entries' THEN
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I)',item.object_name) INTO occupied;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I r WHERE data_kind IS DISTINCT FROM ''PLATFORM_DESCRIPTOR''
    OR isolation_state IS DISTINCT FROM ''active'' OR control_provenance_digest IS NULL
    OR control_provenance_digest !~ ''^[0-9a-f]{64}$'' OR to_jsonb(r)->>''organization_id'' IS NOT NULL
    OR to_jsonb(r)->>''team_id'' IS NOT NULL OR to_jsonb(r)->>''owner_user_id'' IS NOT NULL
    OR visibility IS DISTINCT FROM ''public'' OR id NOT IN (
     ''8f3a5a00-0e64-4d10-a517-0d0b69c1d111''::uuid,''8f3a5a00-0e64-4d10-a517-0d0b69c1d112''::uuid,
     ''8f3a5a00-0e64-4d10-a517-0d0b69c1d114''::uuid))',
    item.object_name) INTO occupied;
  END IF;
  IF occupied THEN RAISE EXCEPTION 'Historical content cannot bootstrap' USING ERRCODE='42501'; END IF;
 END LOOP;
 manifest:=security.local_installation_manifest_digest();
 empty_digest:=encode(public.digest('nessie.local.empty-catalogue.v1:'||manifest,'sha256'),'hex');
 SELECT * INTO key FROM security.scope_signing_keys k WHERE k.key_id=signing_key_id
  AND k.revoked_at IS NULL AND k.not_before<=clock_timestamp() AND k.expires_at>clock_timestamp();
 SELECT * INTO deployment FROM security.scope_deployments d WHERE d.singleton AND d.active
  AND d.database_name=current_database() AND d.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database());
 IF key.key_id IS NULL OR deployment.audience IS NULL THEN
  RAISE EXCEPTION 'Original offline deployment proof required' USING ERRCODE='42501'; END IF;
 receipt.singleton:=true;receipt.id:=gen_random_uuid();receipt.source_manifest_digest:=manifest;
 receipt.empty_catalogue_digest:=empty_digest;receipt.deployment_audience:=deployment.audience;
 receipt.deployment_generation:=deployment.generation;receipt.key_id:=key.key_id;receipt.prepared_at:=clock_timestamp();
 receipt.receipt_signature:=encode(public.hmac(convert_to(security.local_readiness_payload(receipt),'UTF8'),key.key_material,'sha256'),'hex');
 INSERT INTO security.local_installation_readiness SELECT (receipt).*;
END $offline$;
ALTER FUNCTION security.install_empty_local_readiness(text) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.install_empty_local_readiness(text) FROM PUBLIC;

CREATE FUNCTION security.local_readiness_active() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $readiness$
DECLARE r security.local_installation_readiness; key bytea; manifest text;
BEGIN
 SELECT * INTO r FROM security.local_installation_readiness WHERE singleton;
 IF r.id IS NULL OR r.invalidated_at IS NOT NULL OR r.consumed_at IS NOT NULL OR NOT security.local_identity_enabled()
  OR NOT EXISTS(SELECT 1 FROM security.scope_deployments d WHERE d.singleton AND d.active
   AND d.audience=r.deployment_audience AND d.generation=r.deployment_generation
   AND d.database_name=current_database() AND d.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN
  RETURN false; END IF;
 manifest:=security.local_installation_manifest_digest();
 IF manifest IS DISTINCT FROM r.source_manifest_digest THEN RETURN false; END IF;
 SELECT key_material INTO key FROM security.scope_signing_keys k WHERE k.key_id=r.key_id
  AND k.revoked_at IS NULL AND k.not_before<=clock_timestamp() AND k.expires_at>clock_timestamp();
 RETURN key IS NOT NULL AND r.receipt_signature=encode(public.hmac(convert_to(security.local_readiness_payload(r),'UTF8'),key,'sha256'),'hex');
END $readiness$;
ALTER FUNCTION security.local_readiness_active() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.local_readiness_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_readiness_active() TO nessie_auth_broker_owner;

-- Directory inserts invalidate an unused offline receipt unless they are the
-- exact first-owner consume. Deleting historical rows never rearms readiness.
CREATE FUNCTION security.invalidate_local_readiness() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $invalidate$
DECLARE control jsonb:=security.current_control(); c security.local_bootstrap_challenges;
BEGIN
 IF control->>'operation'='auth_bootstrap_local_install' AND control->>'kind'='local_install' THEN
  SELECT * INTO c FROM security.local_bootstrap_challenges WHERE use_nonce::text=control->>'nonce'
   AND consuming_control=control AND consumed_at IS NULL AND expires_at>clock_timestamp()
   AND backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text;
  IF c.id IS NOT NULL AND ((TG_TABLE_NAME='users' AND NEW.id=c.new_user_id)
   OR (TG_TABLE_NAME='organizations' AND NEW.id=c.new_organization_id)
   OR (TG_TABLE_NAME='teams' AND NEW.id=c.new_team_id)) THEN RETURN NEW; END IF;
 END IF;
 UPDATE security.local_installation_readiness SET invalidated_at=clock_timestamp()
  WHERE singleton AND invalidated_at IS NULL AND consumed_at IS NULL;
 RETURN NEW;
END $invalidate$;
ALTER FUNCTION security.invalidate_local_readiness() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.invalidate_local_readiness() FROM PUBLIC;
CREATE TRIGGER invalidate_local_readiness BEFORE INSERT ON public.users FOR EACH ROW
 EXECUTE FUNCTION security.invalidate_local_readiness();
CREATE TRIGGER invalidate_local_readiness BEFORE INSERT ON public.organizations FOR EACH ROW
 EXECUTE FUNCTION security.invalidate_local_readiness();
CREATE TRIGGER invalidate_local_readiness BEFORE INSERT ON public.teams FOR EACH ROW
 EXECUTE FUNCTION security.invalidate_local_readiness();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('local_readiness_payload','install_fixed_local_seed_descriptors','verify_fixed_local_deployment_seeds',
  'local_installation_manifest_digest','install_empty_local_readiness','local_readiness_active','invalidate_local_readiness');
SELECT security.record_table_contracts('security',ARRAY['local_installation_readiness','local_bootstrap_challenges',
 'local_login_routes','local_bootstrap_producer_receipts']);
SELECT security.record_table_contracts('public',ARRAY['users','organizations','teams']);
