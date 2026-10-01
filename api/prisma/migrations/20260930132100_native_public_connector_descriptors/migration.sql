-- Only native compiled descriptors may occupy the three reserved connector identities.
GRANT EXECUTE ON FUNCTION security.dispatch_exact_input(jsonb,text[]) TO nessie_descriptor_broker_owner;
CREATE TABLE security.public_connector_deployment (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), deployment_audience text NOT NULL,
 deployment_generation bigint NOT NULL CHECK(deployment_generation>0), deepcrm_mcp_url text NOT NULL,
 approved_at timestamptz NOT NULL
);
CREATE TABLE security.public_connector_sources (
 catalog_entry_id uuid PRIMARY KEY, manifest_version text NOT NULL, manifest_digest text NOT NULL,
 deployment_audience text NOT NULL, deployment_generation bigint NOT NULL,
 deepcrm_mcp_url text NOT NULL, provenance_digest text NOT NULL UNIQUE CHECK(provenance_digest ~ '^[0-9a-f]{64}$'),
 worker_boot_id uuid NOT NULL, tick_receipt_id uuid NOT NULL, tick_fence text NOT NULL,
 created_at timestamptz NOT NULL
);
CREATE TABLE security.public_connector_seed_commits (
 backend_pid integer NOT NULL, full_xid xid8 NOT NULL, request_control jsonb NOT NULL,
 original_input jsonb NOT NULL, created_at timestamptz NOT NULL,
 PRIMARY KEY(backend_pid,full_xid)
);
DO $tables$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['public_connector_deployment','public_connector_sources','public_connector_seed_commits'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',name);
  EXECUTE format('CREATE POLICY offline_native_descriptor ON security.%I TO nessie_data_owner USING(true) WITH CHECK(true)',name);
  EXECUTE format('CREATE POLICY fixed_native_descriptor ON security.%I TO nessie_descriptor_broker_owner USING(true) WITH CHECK(true)',name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',name,'table','CONTROL');
 END LOOP;
END $tables$;
GRANT SELECT,INSERT,UPDATE ON security.public_connector_deployment TO nessie_data_owner;
GRANT SELECT,INSERT ON security.public_connector_sources TO nessie_descriptor_broker_owner;
GRANT SELECT,INSERT,DELETE ON security.public_connector_seed_commits TO nessie_descriptor_broker_owner;
GRANT SELECT ON security.public_connector_deployment TO nessie_descriptor_broker_owner,nessie_scope_verifier;
GRANT SELECT ON security.public_connector_sources TO nessie_scope_verifier;
CREATE POLICY native_source_predicate ON security.public_connector_deployment TO nessie_scope_verifier USING(true);
CREATE POLICY native_source_predicate ON security.public_connector_sources TO nessie_scope_verifier USING(true);

CREATE FUNCTION security.public_connector_manifest(deepcrm_url text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $manifest$
 SELECT jsonb_set('{"version":"nessie.public-connectors.v1","connectors":[{"api_key_configuration_valid":false,"organization_id":null,"team_id":null,"data_kind":"PLATFORM_DESCRIPTOR","isolation_state":"active","icon_url":null,"signature":null,"status":"published","visibility":"public","locked":false,"locked_at":null,"locked_by":null,"owner_user_id":null,"submitted_at":null,"reviewed_at":null,"reviewed_by":null,"rejection_reason":null,"created_by":"00000000-0000-0000-0000-000000000000","documentation_url":null,"icon_attachment_id":null,"icon_source":null,"icon_resolved_at":null,"moderation_state":"approved","app_source":"nessie","distribution":"remote","featured":false,"featured_order":null,"registry_name":null,"registry_version":null,"upstream":{},"upstream_updated_at":null,"tool_count":null,"resource_count":null,"prompt_count":null,"capabilities_at":null,"id":"b0c7e6d2-7e2a-4f1a-9c3e-000000000001","name":"context7","label":"Context7","description":"Up-to-date code documentation and examples for libraries and frameworks, served over a public no-auth HTTP MCP endpoint.","vendor":"Upstash","source_url":"https://github.com/upstash/context7","protocol":"http","auth_method":"none","auth_config":{"method":"none"},"default_transport_config":{"transport":"http","url":"https://mcp.context7.com/mcp"},"slug":"context7","display_name":"Context7","short_description":"Gives your agents the current documentation for the libraries you actually use, so the code they write matches the version you have installed.","long_description":"Context7 answers the question every coding agent gets wrong from memory: what does this library look like today. It pulls current documentation and working examples for a named package, which is the difference between an agent writing the API that existed two years ago and the one in your lockfile.\n\nIt asks for no account and no keys, so it is the fastest thing here to turn on.","website_url":null,"repository_url":"https://github.com/upstash/context7","primary_category":"development","categories":["development","ai_search"],"tags":["documentation","libraries","frameworks","code examples","api reference"],"aliases":["docs","documentation","library docs","api docs","code examples","reference","context7","upstash"],"trust_level":"verified"},{"api_key_configuration_valid":false,"organization_id":null,"team_id":null,"data_kind":"PLATFORM_DESCRIPTOR","isolation_state":"active","icon_url":null,"signature":null,"status":"published","visibility":"public","locked":false,"locked_at":null,"locked_by":null,"owner_user_id":null,"submitted_at":null,"reviewed_at":null,"reviewed_by":null,"rejection_reason":null,"created_by":"00000000-0000-0000-0000-000000000000","documentation_url":null,"icon_attachment_id":null,"icon_source":null,"icon_resolved_at":null,"moderation_state":"approved","app_source":"nessie","distribution":"remote","featured":false,"featured_order":null,"registry_name":null,"registry_version":null,"upstream":{},"upstream_updated_at":null,"tool_count":null,"resource_count":null,"prompt_count":null,"capabilities_at":null,"id":"b0c7e6d2-7e2a-4f1a-9c3e-000000000002","name":"deep-agent-crawl","label":"deep.agent Crawl","description":"Self-hosted deep.agent web scanning and crawling over MCP. Install with a reachable SSE endpoint such as https://deep-agent.example.com/mcp/sse.","vendor":"deep.agent","source_url":"https://deep.agent","protocol":"sse","auth_method":"bearer","auth_config":{"method":"bearer"},"default_transport_config":{},"slug":"deep-agent-crawl","display_name":"deep.agent Crawl","short_description":"Lets your agents read whole pages and sites for themselves, instead of working from a search snippet.","long_description":"deep.agent Crawl fetches and extracts real page content — a documentation site, a competitor''s pricing page, a long article behind a click — and hands the text to an agent in a form it can reason over. Reach for it when a search result is not enough and the answer is three levels into a site.\n\nIt runs on your own deep.agent deployment, so which sites get visited and what gets kept is your call rather than a vendor''s.","website_url":"https://deep.agent","repository_url":null,"primary_category":"ai_search","categories":["ai_search","data_databases"],"tags":["web scraping","crawling","content extraction","scanning"],"aliases":["crawl","crawler","scrape","scraping","web scraping","spider","fetch pages","deep agent"],"trust_level":"verified"},{"api_key_configuration_valid":false,"organization_id":null,"team_id":null,"data_kind":"PLATFORM_DESCRIPTOR","isolation_state":"active","icon_url":null,"signature":null,"status":"published","visibility":"public","locked":false,"locked_at":null,"locked_by":null,"owner_user_id":null,"submitted_at":null,"reviewed_at":null,"reviewed_by":null,"rejection_reason":null,"created_by":"00000000-0000-0000-0000-000000000000","documentation_url":null,"icon_attachment_id":null,"icon_source":null,"icon_resolved_at":null,"moderation_state":"approved","app_source":"nessie","distribution":"remote","featured":false,"featured_order":null,"registry_name":null,"registry_version":null,"upstream":{},"upstream_updated_at":null,"tool_count":null,"resource_count":null,"prompt_count":null,"capabilities_at":null,"id":"b0c7e6d2-7e2a-4f1a-9c3e-000000000003","name":"deep-crm","label":"DeepCRM","description":"Customer records in the selected UOA team, accessed with your own direct UOA sign-in. DeepCRM applies current record visibility.","vendor":"UnlikeOtherAI","source_url":"https://deepcrm.live","protocol":"http","auth_method":"bearer","auth_config":{"method":"bearer"},"default_transport_config":{"transport":"http","url":"$APPROVED_DEEPCRM_MCP_URL","statelessMcp":true},"slug":"deep-crm","display_name":"DeepCRM","short_description":"Lets your agents work in your team''s customer records — people, companies, deals and their history — as the person who asked.","long_description":"DeepCRM is the customer record store a team chooses as its CRM in Clients. Once it is, agents can look people and companies up, log what happened, move deals along and keep lists tidy — always as the person they are working for, so they see and change exactly what that person could.\n\nEach agent holds only the tools chosen for it, one at a time or a whole group at once. Anything that deletes or reshapes records stays off until an owner turns it on, and a change that needs a second pair of eyes comes back to the conversation to be approved.","website_url":"https://deepcrm.live","repository_url":null,"primary_category":"crm_sales","categories":["crm_sales"],"tags":["crm","customers","contacts","companies","deals","pipeline"],"aliases":["crm","customers","contacts","leads","deals","sales pipeline","customer records","deepcrm"],"trust_level":"nessie"}]}'::jsonb,'{connectors,2,default_transport_config,url}',to_jsonb($1))
$manifest$;
ALTER FUNCTION security.public_connector_manifest(text) OWNER TO nessie_descriptor_broker_owner;
REVOKE ALL ON FUNCTION security.public_connector_manifest(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.public_connector_manifest(text) TO nessie_scope_verifier,nessie_data_owner;

CREATE FUNCTION security.install_public_connector_deployment(deepcrm_url text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $approval$
DECLARE deployment security.scope_deployments;
BEGIN
 IF NOT pg_has_role(current_user,'nessie_data_owner','MEMBER') OR (
  NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AND
  (pg_has_role(current_user,'nessie_runtime','MEMBER') OR pg_has_role(current_user,'nessie_auth_control','MEMBER')
   OR pg_has_role(current_user,'nessie_policy_control','MEMBER') OR pg_has_role(current_user,'nessie_dispatch_control','MEMBER')
   OR pg_has_role(current_user,'nessie_descriptor_control','MEMBER'))) THEN
  RAISE EXCEPTION 'Offline native deployment approval required' USING ERRCODE='42501'; END IF;
 IF deepcrm_url IS NULL OR deepcrm_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/mcp$'
  OR length(deepcrm_url)>2048 THEN RAISE EXCEPTION 'Native deployment endpoint refused' USING ERRCODE='23514'; END IF;
 SELECT * INTO deployment FROM security.scope_deployments d WHERE d.singleton AND d.active
  AND d.database_name=current_database() AND d.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())
  FOR SHARE;
 IF deployment.singleton IS NULL THEN RAISE EXCEPTION 'Active native deployment required' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM security.public_connector_sources s WHERE s.deepcrm_mcp_url<>deepcrm_url
  OR s.deployment_audience<>deployment.audience) THEN
  RAISE EXCEPTION 'Native descriptor disposition required' USING ERRCODE='42501'; END IF;
 INSERT INTO security.public_connector_deployment VALUES(true,deployment.audience,deployment.generation,deepcrm_url,clock_timestamp())
 ON CONFLICT(singleton) DO UPDATE SET deployment_audience=EXCLUDED.deployment_audience,
  deployment_generation=EXCLUDED.deployment_generation,deepcrm_mcp_url=EXCLUDED.deepcrm_mcp_url,approved_at=EXCLUDED.approved_at;
END $approval$;
ALTER FUNCTION security.install_public_connector_deployment(text) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.install_public_connector_deployment(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.install_public_connector_deployment(text) TO nessie_data_owner;

CREATE FUNCTION security.public_connector_source_visible(r jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,security AS $visible$
DECLARE source security.public_connector_sources; approval security.public_connector_deployment;
 expected jsonb; deployment security.scope_deployments;
BEGIN
 IF r->>'id' NOT IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003') AND (r->>'organization_id' IS NOT NULL OR r->>'visibility'<>'public'
  OR r->>'name' NOT IN ('context7','deep-agent-crawl','deep-crm')) THEN RETURN true; END IF;
 SELECT * INTO source FROM security.public_connector_sources s WHERE s.catalog_entry_id=(r->>'id')::uuid;
 SELECT * INTO approval FROM security.public_connector_deployment a WHERE a.singleton;
 SELECT * INTO deployment FROM security.scope_deployments d WHERE d.singleton AND d.active
  AND d.database_name=current_database() AND d.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database());
 IF source.catalog_entry_id IS NULL OR approval.singleton IS NULL OR deployment.singleton IS NULL
  OR approval.deployment_audience<>deployment.audience OR approval.deployment_generation<>deployment.generation
  OR source.deployment_audience<>deployment.audience OR source.deepcrm_mcp_url<>approval.deepcrm_mcp_url
  OR source.manifest_version<>'nessie.public-connectors.v1' OR source.manifest_digest<>'38d9141686dfa9aab97673b29985d8bd74a843c69dd6e65593e9e7e4d2d9d5d8'
  OR source.provenance_digest IS DISTINCT FROM r->>'control_provenance_digest' THEN RETURN false; END IF;
 SELECT value INTO expected FROM jsonb_array_elements(security.public_connector_manifest(approval.deepcrm_mcp_url)->'connectors')
  WHERE value->>'id'=r->>'id';
 RETURN expected IS NOT NULL AND expected IS NOT DISTINCT FROM
  (r-ARRAY['created_at','updated_at','search_vector','control_provenance_digest']);
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $visible$;
ALTER FUNCTION security.public_connector_source_visible(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.public_connector_source_visible(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.public_connector_source_visible(jsonb)
 TO nessie_runtime,nessie_reference_guard_owner,nessie_auth_broker_owner,nessie_policy_broker_owner,nessie_descriptor_broker_owner;
CREATE POLICY native_connector_source ON public.mcp_catalog_entries AS RESTRICTIVE FOR ALL
 TO nessie_runtime,nessie_reference_guard_owner,nessie_auth_broker_owner,nessie_policy_broker_owner
 USING(security.public_connector_source_visible(to_jsonb(mcp_catalog_entries)))
 WITH CHECK(security.public_connector_source_visible(to_jsonb(mcp_catalog_entries)));
-- Code-publication metadata only, under an actual original Team admission.
-- This never exposes another catalogue or grants an instance/tool/credential.
CREATE POLICY native_connector_read ON public.mcp_catalog_entries FOR SELECT TO nessie_runtime
 USING(id IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003') AND data_kind='PLATFORM_DESCRIPTOR' AND isolation_state='active'
  AND status='published' AND visibility='public' AND organization_id IS NULL AND team_id IS NULL
  AND owner_user_id IS NULL AND reviewed_by IS NULL
  AND security.verified_scope()->>'organizationId' IS NOT NULL
  AND security.verified_scope()->>'teamId' IS NOT NULL
  AND security.public_connector_source_visible(to_jsonb(mcp_catalog_entries)));

-- The private fixed function is the only descriptor operation allowed to read or insert these rows.
GRANT SELECT,INSERT,UPDATE(id) ON public.mcp_catalog_entries TO nessie_descriptor_broker_owner;
CREATE POLICY native_connector_seed_read ON public.mcp_catalog_entries FOR SELECT TO nessie_descriptor_broker_owner
 USING(id IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003') AND security.current_control()->>'operation'='descriptor_install_public_connector_descriptors');
CREATE POLICY native_connector_seed_insert ON public.mcp_catalog_entries FOR INSERT TO nessie_descriptor_broker_owner
 WITH CHECK(id IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003') AND security.current_control()->>'operation'='descriptor_install_public_connector_descriptors');
CREATE POLICY native_connector_seed_lock ON public.mcp_catalog_entries FOR UPDATE TO nessie_descriptor_broker_owner
 USING(id IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003') AND security.current_control()->>'operation'='descriptor_install_public_connector_descriptors') WITH CHECK(false);
GRANT SELECT(id,generation,deployment_audience,boot_digest,issued_at,expires_at,revoked_at)
 ON security.worker_boot_receipts TO nessie_descriptor_broker_owner;
GRANT UPDATE(id) ON security.worker_boot_receipts TO nessie_descriptor_broker_owner;
GRANT SELECT(id,worker_boot_id,tick_kind,fence,nonce_digest,settled_at,lease_expires_at)
 ON security.control_tick_claims TO nessie_descriptor_broker_owner;
GRANT UPDATE(id) ON security.control_tick_claims TO nessie_descriptor_broker_owner;
CREATE POLICY native_descriptor_original_boot ON security.worker_boot_receipts FOR SELECT TO nessie_descriptor_broker_owner
 USING(security.current_control()->>'operation'='descriptor_install_public_connector_descriptors'
  AND id=(security.current_control()->>'authorityRef')::uuid);
CREATE POLICY native_descriptor_original_tick ON security.control_tick_claims FOR SELECT TO nessie_descriptor_broker_owner
 USING(security.current_control()->>'operation'='descriptor_install_public_connector_descriptors'
  AND worker_boot_id=(security.current_control()->>'authorityRef')::uuid AND tick_kind='core_code_descriptor_seed');

CREATE POLICY native_descriptor_boot_lock ON security.worker_boot_receipts FOR UPDATE TO nessie_descriptor_broker_owner
 USING(security.current_control()->>'operation'='descriptor_install_public_connector_descriptors'
  AND id=(security.current_control()->>'authorityRef')::uuid) WITH CHECK(false);
CREATE POLICY native_descriptor_tick_lock ON security.control_tick_claims FOR UPDATE TO nessie_descriptor_broker_owner
 USING(security.current_control()->>'operation'='descriptor_install_public_connector_descriptors'
  AND worker_boot_id=(security.current_control()->>'authorityRef')::uuid AND tick_kind='core_code_descriptor_seed') WITH CHECK(false);
GRANT SELECT,UPDATE(singleton) ON security.scope_deployments TO nessie_descriptor_broker_owner;
CREATE POLICY native_descriptor_deployment_read ON security.scope_deployments FOR SELECT TO nessie_descriptor_broker_owner
 USING(singleton AND active AND security.current_control()->>'operation'='descriptor_install_public_connector_descriptors');
CREATE POLICY native_descriptor_deployment_lock ON security.scope_deployments FOR UPDATE TO nessie_descriptor_broker_owner
 USING(singleton AND active AND security.current_control()->>'operation'='descriptor_install_public_connector_descriptors') WITH CHECK(false);
GRANT UPDATE(singleton) ON security.public_connector_deployment TO nessie_descriptor_broker_owner;

CREATE FUNCTION security.lock_public_connector_seed(input jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $lock$
DECLARE control jsonb:=security.current_control(); approval security.public_connector_deployment;
BEGIN
 IF control->>'operation' IS DISTINCT FROM 'descriptor_install_public_connector_descriptors'
  OR security.local_bootstrap_operational_ready() IS DISTINCT FROM true
  OR security.control_tick_proof_active(input,'core_code_descriptor_seed') IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original native descriptor purpose refused' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM security.scope_deployments d WHERE d.singleton AND d.active FOR SHARE;
 PERFORM 1 FROM security.worker_boot_receipts b WHERE b.id=(control->>'authorityRef')::uuid FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original native BOOT missing' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM security.control_tick_claims t WHERE t.id=(input->>'receiptId')::uuid
  AND t.worker_boot_id=(control->>'authorityRef')::uuid AND t.fence=input->>'fence' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original native tick missing' USING ERRCODE='42501'; END IF;
 SELECT a.* INTO approval FROM security.public_connector_deployment a JOIN security.scope_deployments d
  ON d.singleton AND d.active AND a.deployment_audience=d.audience AND a.deployment_generation=d.generation
  WHERE a.singleton FOR SHARE OF a;
 IF approval.singleton IS NULL OR approval.deepcrm_mcp_url IS DISTINCT FROM input->>'deepCrmMcpUrl'
  OR security.local_bootstrap_operational_ready() IS DISTINCT FROM true
  OR security.control_tick_proof_active(input,'core_code_descriptor_seed') IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM security.worker_boot_receipts b
   WHERE b.id=(control->>'authorityRef')::uuid AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM security.control_tick_claims t WHERE t.id=(input->>'receiptId')::uuid
   AND t.worker_boot_id=(control->>'authorityRef')::uuid AND t.tick_kind='core_code_descriptor_seed'
   AND t.fence=input->>'fence' AND t.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
   AND t.settled_at IS NULL AND t.lease_expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Approved original native deployment required' USING ERRCODE='42501'; END IF;
END $lock$;
ALTER FUNCTION security.lock_public_connector_seed(jsonb) OWNER TO nessie_descriptor_broker_owner;
REVOKE ALL ON FUNCTION security.lock_public_connector_seed(jsonb) FROM PUBLIC;

CREATE FUNCTION security.descriptor_control_write_permitted(tab text,op text,previous jsonb,r jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $write$
DECLARE permit security.public_connector_seed_commits;
BEGIN
 IF tab<>'mcp_catalog_entries' OR op<>'INSERT' OR previous<>'{}'::jsonb
  OR security.current_control()->>'operation' IS DISTINCT FROM 'descriptor_install_public_connector_descriptors' THEN RETURN false; END IF;
 SELECT * INTO permit FROM security.public_connector_seed_commits p WHERE p.backend_pid=pg_backend_pid()
  AND p.full_xid=pg_current_xact_id() AND p.request_control=security.current_control();
 IF permit.backend_pid IS NULL THEN RETURN false; END IF;
 PERFORM security.lock_public_connector_seed(permit.original_input);
 RETURN security.public_connector_source_visible(r);
END $write$;
ALTER FUNCTION security.descriptor_control_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_descriptor_broker_owner;
REVOKE ALL ON FUNCTION security.descriptor_control_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;

CREATE FUNCTION security.descriptor_install_public_connector_descriptors(input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $seed$
DECLARE control jsonb:=security.require_control(input,'descriptor_install_public_connector_descriptors','nessie_descriptor_control');
 approval security.public_connector_deployment; row_data jsonb; existing jsonb; source security.public_connector_sources;
 provenance text; result public.mcp_catalog_entries;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind',
  'purpose','manifestVersion','manifestDigest','deepCrmMcpUrl']);
 IF input->>'purpose' IS DISTINCT FROM 'native_public_connector_descriptors'
  OR input->>'manifestVersion' IS DISTINCT FROM 'nessie.public-connectors.v1' OR input->>'manifestDigest' IS DISTINCT FROM '38d9141686dfa9aab97673b29985d8bd74a843c69dd6e65593e9e7e4d2d9d5d8' THEN
  RAISE EXCEPTION 'Compiled native connector manifest required' USING ERRCODE='42501'; END IF;
 PERFORM security.lock_public_connector_seed(input);
 SELECT * INTO approval FROM security.public_connector_deployment a WHERE a.singleton;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:native-public-connectors:v1',0));
 PERFORM security.lock_public_connector_seed(input);
 INSERT INTO security.public_connector_seed_commits VALUES(pg_backend_pid(),pg_current_xact_id(),control,
  input-'_controlAssertion',clock_timestamp());
 FOR row_data IN SELECT value FROM jsonb_array_elements(security.public_connector_manifest(approval.deepcrm_mcp_url)->'connectors') LOOP
  SELECT to_jsonb(c) INTO existing FROM public.mcp_catalog_entries c WHERE c.id=(row_data->>'id')::uuid FOR UPDATE;
  SELECT * INTO source FROM security.public_connector_sources s WHERE s.catalog_entry_id=(row_data->>'id')::uuid;
  IF existing IS NOT NULL THEN
   IF source.catalog_entry_id IS NULL OR NOT security.public_connector_source_visible(existing) THEN
    RAISE EXCEPTION 'Backed-up drained historical descriptor disposition required' USING ERRCODE='42501'; END IF;
   CONTINUE;
  END IF;
  IF source.catalog_entry_id IS NOT NULL THEN RAISE EXCEPTION 'Retired native descriptor requires disposition' USING ERRCODE='42501'; END IF;
  provenance:=encode(public.digest(jsonb_build_array('nessie.public-connectors.v1','38d9141686dfa9aab97673b29985d8bd74a843c69dd6e65593e9e7e4d2d9d5d8',approval.deployment_audience,
   approval.deployment_generation,approval.deepcrm_mcp_url,row_data->>'id',control->>'authorityRef',input->>'receiptId',
   input->>'fence')::text,'sha256'),'hex');
  INSERT INTO security.public_connector_sources VALUES((row_data->>'id')::uuid,'nessie.public-connectors.v1','38d9141686dfa9aab97673b29985d8bd74a843c69dd6e65593e9e7e4d2d9d5d8',
   approval.deployment_audience,approval.deployment_generation,approval.deepcrm_mcp_url,provenance,
   (control->>'authorityRef')::uuid,(input->>'receiptId')::uuid,input->>'fence',clock_timestamp());
  row_data:=row_data||jsonb_build_object('control_provenance_digest',provenance,
   'created_at',clock_timestamp(),'updated_at',clock_timestamp());
  INSERT INTO public.mcp_catalog_entries SELECT (jsonb_populate_record(NULL::public.mcp_catalog_entries,row_data)).*
   RETURNING * INTO result;
  IF NOT security.public_connector_source_visible(to_jsonb(result)) THEN
   RAISE EXCEPTION 'Native descriptor row contract changed' USING ERRCODE='42501'; END IF;
 END LOOP;
 PERFORM security.lock_public_connector_seed(input);
 RETURN jsonb_build_object('seeded',3);
END $seed$;
ALTER FUNCTION security.descriptor_install_public_connector_descriptors(jsonb) OWNER TO nessie_descriptor_broker_owner;
REVOKE ALL ON FUNCTION security.descriptor_install_public_connector_descriptors(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.descriptor_install_public_connector_descriptors(jsonb) TO nessie_descriptor_control;

CREATE FUNCTION security.check_public_connector_seed_commit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $commit$
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()
  OR NEW.request_control IS DISTINCT FROM security.current_control() THEN
  RAISE EXCEPTION 'Original native producer transaction required' USING ERRCODE='42501'; END IF;
 PERFORM security.lock_public_connector_seed(NEW.original_input);
 IF EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003')
  AND NOT security.public_connector_source_visible(to_jsonb(c)))
  OR (SELECT count(*) FROM public.mcp_catalog_entries c WHERE c.id IN ('b0c7e6d2-7e2a-4f1a-9c3e-000000000001','b0c7e6d2-7e2a-4f1a-9c3e-000000000002','b0c7e6d2-7e2a-4f1a-9c3e-000000000003'))<>3 THEN
  RAISE EXCEPTION 'Complete native producer manifest required' USING ERRCODE='42501'; END IF;
 DELETE FROM security.public_connector_seed_commits p WHERE p.backend_pid=NEW.backend_pid AND p.full_xid=NEW.full_xid;
 RETURN NEW;
END $commit$;
ALTER FUNCTION security.check_public_connector_seed_commit() OWNER TO nessie_descriptor_broker_owner;
REVOKE ALL ON FUNCTION security.check_public_connector_seed_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER native_connector_commit AFTER INSERT ON security.public_connector_seed_commits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.check_public_connector_seed_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('public_connector_manifest','install_public_connector_deployment','public_connector_source_visible','lock_public_connector_seed','descriptor_control_write_permitted','descriptor_install_public_connector_descriptors','check_public_connector_seed_commit');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_exact_input') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['public_connector_deployment','public_connector_sources',
 'public_connector_seed_commits','worker_boot_receipts','control_tick_claims','scope_deployments']);
SELECT security.record_table_contracts('public',ARRAY['mcp_catalog_entries']);
