-- Every deployment boot proves its own startup separation and runner registration.
ALTER TABLE security.control_tick_claims DROP CONSTRAINT control_tick_claims_tick_kind_time_bucket_key;
CREATE UNIQUE INDEX original_global_tick_bucket ON security.control_tick_claims(tick_kind,time_bucket)
 WHERE tick_kind NOT IN ('deepsignal_key_separation','runner_registration');
CREATE UNIQUE INDEX original_boot_tick_bucket ON security.control_tick_claims(tick_kind,time_bucket,worker_boot_id)
 WHERE tick_kind IN ('deepsignal_key_separation','runner_registration');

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
 IF input->>'kind' IN ('deepsignal_key_separation','runner_registration') THEN
  INSERT INTO security.control_tick_claims(id,tick_kind,time_bucket,worker_boot_id,fence,nonce_digest,issued_at,lease_expires_at)
   VALUES(gen_random_uuid(),input->>'kind',bucket,boot.id,encode(public.gen_random_bytes(32),'hex'),
    encode(public.digest(nonce,'sha256'),'hex'),statement_timestamp(),
    LEAST(boot.expires_at,statement_timestamp()+interval '60 seconds'))
   ON CONFLICT(tick_kind,time_bucket,worker_boot_id) WHERE tick_kind IN ('deepsignal_key_separation','runner_registration')
   DO UPDATE SET fence=EXCLUDED.fence,nonce_digest=EXCLUDED.nonce_digest,issued_at=EXCLUDED.issued_at,
    lease_expires_at=EXCLUDED.lease_expires_at WHERE security.control_tick_claims.settled_at IS NULL
    AND security.control_tick_claims.lease_expires_at<=statement_timestamp() RETURNING * INTO tick;
 ELSE
  INSERT INTO security.control_tick_claims(id,tick_kind,time_bucket,worker_boot_id,fence,nonce_digest,issued_at,lease_expires_at)
   VALUES(gen_random_uuid(),input->>'kind',bucket,boot.id,encode(public.gen_random_bytes(32),'hex'),
    encode(public.digest(nonce,'sha256'),'hex'),statement_timestamp(),
    LEAST(boot.expires_at,statement_timestamp()+interval '60 seconds'))
   ON CONFLICT(tick_kind,time_bucket) WHERE tick_kind NOT IN ('deepsignal_key_separation','runner_registration')
   DO UPDATE SET worker_boot_id=EXCLUDED.worker_boot_id,fence=EXCLUDED.fence,nonce_digest=EXCLUDED.nonce_digest,
    issued_at=EXCLUDED.issued_at,lease_expires_at=EXCLUDED.lease_expires_at WHERE security.control_tick_claims.settled_at IS NULL
    AND security.control_tick_claims.lease_expires_at<=statement_timestamp() RETURNING * INTO tick;
 END IF;
 IF tick.id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('receiptId',tick.id,'tickKind',tick.tick_kind,'fence',tick.fence,'nonce',nonce,'workerBootId',boot.id);
END $claim$;

DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_runner_registry_owner') THEN
  CREATE ROLE nessie_runner_registry_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_runner_registry_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe fixed runner owner';
 END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_runner_registry_owner;
GRANT EXECUTE ON FUNCTION security.require_control(jsonb,text,text),security.current_control(),
 security.control_tick_proof_active(jsonb,text),security.dispatch_exact_input(jsonb,text[])
 TO nessie_runner_registry_owner;

CREATE TABLE security.execution_runner_boots (
 runner_id uuid PRIMARY KEY REFERENCES public.execution_runners(id),
 worker_boot_id uuid NOT NULL REFERENCES security.worker_boot_receipts(id),
 provider text NOT NULL CHECK(provider IN ('docker','gcloud')),
 available boolean NOT NULL,modes text[] NOT NULL CHECK(cardinality(modes)<=3 AND modes<@ARRAY['container','vm','function']::text[]),
 heartbeat_at timestamptz NOT NULL,UNIQUE(worker_boot_id,provider)
);
ALTER TABLE security.execution_runner_boots OWNER TO nessie_data_owner;
ALTER TABLE security.execution_runner_boots ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.execution_runner_boots FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.execution_runner_boots FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON security.execution_runner_boots TO nessie_runner_registry_owner;
CREATE POLICY fixed_runner_registry ON security.execution_runner_boots TO nessie_runner_registry_owner
 USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','execution_runner_boots','table','PRIVATE_AUTHORITY');

GRANT SELECT(id,provider,label,status,heartbeat_at),INSERT,
 UPDATE(status,heartbeat_at,updated_at) ON public.execution_runners TO nessie_runner_registry_owner;
CREATE POLICY fixed_runner_registry ON public.execution_runners TO nessie_runner_registry_owner
 USING(organization_id IS NULL AND EXISTS(SELECT 1 FROM security.execution_runner_boots r WHERE r.runner_id=id))
 WITH CHECK(organization_id IS NULL AND metadata='{}'::jsonb AND capabilities='{}'::jsonb);

CREATE FUNCTION security.dispatch_register_own_runner(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $register$
DECLARE control jsonb := security.require_control(input,'dispatch_register_own_runner','nessie_dispatch_control');
 runner uuid; compiled_modes text[];
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind',
  'provider','available','modes']);
 IF NOT security.control_tick_proof_active(input,'runner_registration')
  OR input->>'provider' NOT IN ('docker','gcloud') OR jsonb_typeof(input->'provider')<>'string'
  OR jsonb_typeof(input->'available')<>'boolean' OR jsonb_typeof(input->'modes')<>'array'
  OR jsonb_array_length(input->'modes')>3 OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'modes') m
   WHERE jsonb_typeof(m)<>'string' OR m#>>'{}' NOT IN ('container','vm','function')) THEN
  RAISE EXCEPTION 'Original runner registration refused' USING ERRCODE='42501';
 END IF;
 SELECT ARRAY(SELECT DISTINCT m#>>'{}' FROM jsonb_array_elements(input->'modes') m ORDER BY 1) INTO compiled_modes;
 SELECT r.runner_id INTO runner FROM security.execution_runner_boots r
  WHERE r.worker_boot_id=(input->>'workerBootId')::uuid AND r.provider=input->>'provider' FOR UPDATE;
 IF runner IS NULL THEN
  runner := gen_random_uuid();
  INSERT INTO public.execution_runners(id,organization_id,provider,label,capabilities,status,heartbeat_at,metadata,created_at,updated_at)
   VALUES(runner,NULL,(input->>'provider')::public."ExecutionProvider",'boot:'||(input->>'workerBootId'),
    '{}'::jsonb,'active',statement_timestamp(),'{}'::jsonb,statement_timestamp(),statement_timestamp());
  INSERT INTO security.execution_runner_boots(runner_id,worker_boot_id,provider,available,modes,heartbeat_at)
   VALUES(runner,(input->>'workerBootId')::uuid,input->>'provider',(input->>'available')::boolean,compiled_modes,statement_timestamp());
 ELSE
  UPDATE security.execution_runner_boots SET available=(input->>'available')::boolean,modes=compiled_modes,
   heartbeat_at=statement_timestamp() WHERE runner_id=runner;
  UPDATE public.execution_runners SET status='active',heartbeat_at=statement_timestamp(),updated_at=statement_timestamp()
   WHERE id=runner;
 END IF;
 RETURN jsonb_build_object('registered',true);
END $register$;

CREATE FUNCTION security.dispatch_heartbeat_own_runner(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $heartbeat$
DECLARE control jsonb := security.require_control(input,'dispatch_heartbeat_own_runner','nessie_dispatch_control');
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']);
 IF NOT security.control_tick_proof_active(input,'runner_registration') THEN
  RAISE EXCEPTION 'Original runner heartbeat refused' USING ERRCODE='42501'; END IF;
 UPDATE security.execution_runner_boots SET heartbeat_at=statement_timestamp()
  WHERE worker_boot_id=(input->>'workerBootId')::uuid;
 UPDATE public.execution_runners SET heartbeat_at=statement_timestamp(),updated_at=statement_timestamp()
  WHERE id IN (SELECT runner_id FROM security.execution_runner_boots WHERE worker_boot_id=(input->>'workerBootId')::uuid);
 RETURN jsonb_build_object('renewed',true);
END $heartbeat$;

CREATE FUNCTION security.execution_receipt_scope_active(fields jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $scope$
 SELECT COALESCE(CASE fields->>12 WHEN 'job_claim' THEN security.job_authority_active(fields)
  WHEN 'sweep_claim' THEN security.sweep_authority_active(fields) ELSE false END,false)
$scope$;
ALTER FUNCTION security.execution_receipt_scope_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.execution_receipt_scope_active(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.execution_receipt_scope_active(jsonb) TO nessie_dispatch_broker_owner;

CREATE FUNCTION security.execution_claim_boot(input jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE control jsonb := security.current_control(); boot security.worker_boot_receipts;
 fields jsonb; principal_kind text; original_boot uuid;
BEGIN
 IF control IS NULL OR control->>'issuerId'<>'dispatch' OR control->>'kind' NOT IN ('job_receipt','sweep_receipt')
  OR control->>'operation'<>'dispatch_list_capacity_for_admitted_execution' THEN RETURN NULL; END IF;
 boot := security.dispatch_live_boot(control,input);
 IF control->>'kind'='job_receipt' THEN
  SELECT c.principal_kind,c.worker_boot_id INTO principal_kind,original_boot FROM security.job_claim_receipts c
   WHERE c.id=(control->>'authorityRef')::uuid AND c.fence=control->>'authorityFence';
 ELSE
  SELECT c.principal_kind,c.worker_boot_id INTO principal_kind,original_boot FROM security.sweep_claim_receipts c
   WHERE c.id=(control->>'authorityRef')::uuid AND c.fence=control->>'authorityFence';
 END IF;
 IF original_boot IS NULL OR original_boot<>boot.id THEN RETURN NULL; END IF;
 fields := jsonb_build_array('','','','','','','',control->>'organizationId',control->>'teamId',principal_kind,
  control->>'principalId',control->>'subjectVersion',CASE control->>'kind' WHEN 'job_receipt' THEN 'job_claim' ELSE 'sweep_claim' END,
  control->>'authorityRef',control->>'authorityFence',COALESCE(control->>'externalOrganizationId',''),
  COALESCE(control->>'externalTeamId',''),'',control->>'expiresAt');
 IF NOT security.execution_receipt_scope_active(fields) THEN RETURN NULL; END IF;
 RETURN original_boot;
END $source$;
ALTER FUNCTION security.execution_claim_boot(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.execution_claim_boot(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.execution_claim_boot(jsonb) TO nessie_runner_registry_owner;

GRANT SELECT(id,organization_id,team_id,isolation_state,template_id) ON public.execution_environment_instances
 TO nessie_runner_registry_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,provider) ON public.execution_environment_templates
 TO nessie_runner_registry_owner;
CREATE POLICY fixed_capacity_source ON public.execution_environment_instances FOR SELECT TO nessie_runner_registry_owner
 USING(isolation_state='active' AND organization_id::text=security.current_control()->>'organizationId'
  AND team_id::text=security.current_control()->>'teamId');
CREATE POLICY fixed_capacity_source ON public.execution_environment_templates FOR SELECT TO nessie_runner_registry_owner
 USING(isolation_state='active' AND organization_id::text=security.current_control()->>'organizationId'
  AND team_id::text=security.current_control()->>'teamId');

CREATE FUNCTION security.runner_boot_live(boot_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $live$
 SELECT EXISTS(SELECT 1 FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE b.id=boot_id AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp())
$live$;
ALTER FUNCTION security.runner_boot_live(uuid) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.runner_boot_live(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.runner_boot_live(uuid) TO nessie_runner_registry_owner;

CREATE FUNCTION security.dispatch_own_runner(boot_id uuid,runner_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $owned$
 SELECT security.runner_boot_live($1) AND EXISTS(SELECT 1 FROM security.execution_runner_boots r
  WHERE r.runner_id=$2 AND r.worker_boot_id=$1
   AND r.heartbeat_at>statement_timestamp()-interval '90 seconds')
$owned$;
ALTER FUNCTION security.dispatch_own_runner(uuid,uuid) OWNER TO nessie_runner_registry_owner;
REVOKE ALL ON FUNCTION security.dispatch_own_runner(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_own_runner(uuid,uuid) TO nessie_dispatch_broker_owner;

-- A content transaction proves the original private source before control consumes its one-use projection.
CREATE TABLE security.execution_capacity_purposes (
 id uuid PRIMARY KEY,instance_id uuid NOT NULL,template_id uuid NOT NULL,instance_revision timestamp NOT NULL,
 organization_id uuid NOT NULL,team_id uuid NOT NULL,provider text NOT NULL CHECK(provider IN ('docker','gcloud')),
 principal_kind text NOT NULL,principal_id text NOT NULL,subject_version text NOT NULL,
 authority_kind text NOT NULL CHECK(authority_kind IN ('job_claim','sweep_claim')),
 authority_ref uuid NOT NULL,authority_fence text NOT NULL,expires_at timestamptz NOT NULL,consumed_at timestamptz
);
ALTER TABLE security.execution_capacity_purposes OWNER TO nessie_data_owner;
ALTER TABLE security.execution_capacity_purposes ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.execution_capacity_purposes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.execution_capacity_purposes FROM PUBLIC;
GRANT SELECT,INSERT ON security.execution_capacity_purposes TO nessie_scope_verifier;
GRANT SELECT,UPDATE ON security.execution_capacity_purposes TO nessie_runner_registry_owner;
CREATE POLICY original_capacity_capture ON security.execution_capacity_purposes TO nessie_scope_verifier
 USING(true) WITH CHECK(true);
CREATE POLICY original_capacity_consumption ON security.execution_capacity_purposes TO nessie_runner_registry_owner
 USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','execution_capacity_purposes','table','PRIVATE_AUTHORITY');
GRANT SELECT(id,organization_id,team_id,isolation_state,template_id,updated_at) ON public.execution_environment_instances
 TO nessie_scope_verifier;
GRANT SELECT(id,organization_id,team_id,isolation_state,provider) ON public.execution_environment_templates
 TO nessie_scope_verifier;
CREATE POLICY original_capacity_capture ON public.execution_environment_instances FOR SELECT TO nessie_scope_verifier
 USING(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId');
CREATE POLICY original_capacity_capture ON public.execution_environment_templates FOR SELECT TO nessie_scope_verifier
 USING(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId');
GRANT EXECUTE ON FUNCTION security.private_pa_execution_environment_instances_visible(uuid) TO nessie_scope_verifier;

CREATE FUNCTION security.issue_execution_capacity_purpose(input jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb := security.verified_scope(); instance_ref uuid; template_ref uuid; revision timestamp;
 purpose uuid := gen_random_uuid();
BEGIN
 IF s IS NULL OR s->>'authorityKind' NOT IN ('job_claim','sweep_claim')
  OR jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['provider','instanceId']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE k NOT IN ('provider','instanceId'))
  OR input->>'provider' NOT IN ('docker','gcloud')
  OR NOT security.private_pa_execution_environment_instances_visible((input->>'instanceId')::uuid) THEN
  RAISE EXCEPTION 'Original execution source refused' USING ERRCODE='42501'; END IF;
 SELECT i.id,i.template_id,i.updated_at INTO instance_ref,template_ref,revision
  FROM public.execution_environment_instances i JOIN public.execution_environment_templates t ON t.id=i.template_id
   AND t.organization_id=i.organization_id AND t.team_id=i.team_id AND t.isolation_state='active'
  WHERE i.id=(input->>'instanceId')::uuid AND t.provider::text=input->>'provider';
 IF instance_ref IS NULL THEN RAISE EXCEPTION 'Original execution source refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.execution_capacity_purposes VALUES(purpose,instance_ref,template_ref,revision,
  (s->>'organizationId')::uuid,(s->>'teamId')::uuid,input->>'provider',s->>'principalKind',s->>'principalId',
  s->>'subjectVersion',s->>'authorityKind',(s->>'authorityRef')::uuid,s->>'authorityFence',
  LEAST(to_timestamp((s->>'expiresAt')::numeric/1000),statement_timestamp()+interval '30 seconds'),NULL);
 RETURN purpose;
END $capture$;
ALTER FUNCTION security.issue_execution_capacity_purpose(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.issue_execution_capacity_purpose(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.issue_execution_capacity_purpose(jsonb) TO nessie_runtime;
GRANT SELECT(updated_at) ON public.execution_environment_instances TO nessie_runner_registry_owner;

CREATE FUNCTION security.dispatch_list_capacity_for_admitted_execution(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capacity$
DECLARE control jsonb := security.require_control(input,'dispatch_list_capacity_for_admitted_execution','nessie_dispatch_control');
 original_boot uuid; result jsonb; purpose security.execution_capacity_purposes;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','provider','instanceId','purposeId']);
 original_boot := security.execution_claim_boot(input);
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (control->>'organizationId')||':'||(control->>'teamId'),2300));
 SELECT * INTO purpose FROM security.execution_capacity_purposes p WHERE p.id=(input->>'purposeId')::uuid
  AND p.instance_id=(input->>'instanceId')::uuid AND p.provider=input->>'provider'
  AND p.organization_id::text=control->>'organizationId' AND p.team_id::text=control->>'teamId'
  AND p.principal_id=control->>'principalId' AND p.subject_version=control->>'subjectVersion'
  AND p.authority_ref::text=control->>'authorityRef' AND p.authority_fence=control->>'authorityFence'
  AND p.authority_kind=CASE control->>'kind' WHEN 'job_receipt' THEN 'job_claim' WHEN 'sweep_receipt' THEN 'sweep_claim' END
  AND p.consumed_at IS NULL AND p.expires_at>statement_timestamp() FOR UPDATE;
 IF original_boot IS NULL OR input->>'provider' NOT IN ('docker','gcloud') OR NOT EXISTS(
  SELECT 1 FROM public.execution_environment_instances i JOIN public.execution_environment_templates t ON t.id=i.template_id
   AND t.organization_id=i.organization_id AND t.team_id=i.team_id AND t.isolation_state='active'
   WHERE i.id=purpose.instance_id AND i.template_id=purpose.template_id AND i.updated_at=purpose.instance_revision
    AND t.provider::text=input->>'provider') THEN
  RAISE EXCEPTION 'Original execution capacity refused' USING ERRCODE='42501'; END IF;
 UPDATE security.execution_capacity_purposes SET consumed_at=statement_timestamp() WHERE id=purpose.id;
 SELECT COALESCE(jsonb_agg(x.dto),'[]'::jsonb) INTO result FROM (SELECT jsonb_build_object('id',r.runner_id,
  'provider',r.provider,'available',r.available,'modes',r.modes,'workerBootId',r.worker_boot_id,
  'local',r.worker_boot_id=original_boot) dto FROM security.execution_runner_boots r
  JOIN public.execution_runners e ON e.id=r.runner_id WHERE r.provider=input->>'provider'
   AND e.status='active' AND r.heartbeat_at>statement_timestamp()-interval '90 seconds'
   AND security.runner_boot_live(r.worker_boot_id) ORDER BY r.worker_boot_id,r.runner_id LIMIT 100) x;
 RETURN result;
END $capacity$;

CREATE FUNCTION security.dispatch_expire_stale_runner(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $reap$
DECLARE control jsonb := security.require_control(input,'dispatch_expire_stale_runner','nessie_dispatch_control');
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']);
 IF NOT security.control_tick_proof_active(input,'stale_runner_reap') THEN
  RAISE EXCEPTION 'Original runner reaper refused' USING ERRCODE='42501'; END IF;
 UPDATE public.execution_runners SET status='offline',updated_at=statement_timestamp() WHERE id IN (
  SELECT r.runner_id FROM security.execution_runner_boots r WHERE r.heartbeat_at<=statement_timestamp()-interval '90 seconds'
   OR NOT security.runner_boot_live(r.worker_boot_id));
 RETURN jsonb_build_object('retired',true);
END $reap$;

DO $closure$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN ('dispatch_register_own_runner','dispatch_heartbeat_own_runner',
   'dispatch_list_capacity_for_admitted_execution','dispatch_expire_stale_runner') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_runner_registry_owner',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_control',f.signature);
 END LOOP;
END $closure$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('dispatch_claim_control_tick','dispatch_register_own_runner','dispatch_heartbeat_own_runner',
  'execution_receipt_scope_active','execution_claim_boot','runner_boot_live',
  'dispatch_own_runner',
  'dispatch_list_capacity_for_admitted_execution','dispatch_expire_stale_runner','issue_execution_capacity_purpose',
  'private_pa_execution_environment_instances_visible','require_control','current_control',
  'control_tick_proof_active','dispatch_exact_input')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['control_tick_claims','execution_runner_boots','execution_capacity_purposes']);
SELECT security.record_table_contracts('public',ARRAY['execution_runners','execution_environment_instances','execution_environment_templates']);
