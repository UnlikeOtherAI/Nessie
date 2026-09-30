-- A fixed original-authorized queue source projection has a dedicated owner.
-- It is never inherited by a serving login and exports neither payload nor token.
DO $owner$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_mcp_execution_projection_owner') THEN
  CREATE ROLE nessie_mcp_execution_projection_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
   NOINHERIT NOREPLICATION NOBYPASSRLS;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_mcp_execution_projection_owner'
  AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_mcp_execution_projection_owner') OR member=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_mcp_execution_projection_owner')) THEN
  RAISE EXCEPTION 'Original projection role must remain private and unprivileged'; END IF;
END $owner$;
GRANT USAGE ON SCHEMA public,security TO nessie_mcp_execution_projection_owner;
GRANT EXECUTE ON FUNCTION security.require_team_scope(),security.verified_scope()
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,claim_receipt_id,claim_fence,status,locked_until,topic,
 source_authority_ref,source_authority_fence,authorizer_user_id,payload) ON public.queue_jobs
 TO nessie_mcp_execution_projection_owner;
CREATE POLICY mcp_exact_original_executable ON public.queue_jobs FOR SELECT TO nessie_mcp_execution_projection_owner
 USING(isolation_state='active' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim'
  AND claim_receipt_id::text=security.verified_scope()->>'authorityRef'
  AND claim_fence=security.verified_scope()->>'authorityFence' AND status='processing' AND locked_until>clock_timestamp()
  AND topic='run.execute' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND authorizer_user_id::text=security.verified_scope()->>'principalId'
  AND source_authority_ref::text=security.verified_scope()->>'sourceAuthorityRef'
  AND source_authority_fence=security.verified_scope()->>'sourceAuthorityFence');
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,thread_id,trigger_id,status,cancel_requested_at,
 executor_token,principal_user_id) ON public.runs TO nessie_mcp_execution_projection_owner;
-- PostgreSQL requires an UPDATE column grant/policy for FOR SHARE. This
-- immutable id cannot change, and this private NOLOGIN owner has no callable
-- mutation. Its only function is the closed original-execution projection.
GRANT UPDATE(id) ON public.runs TO nessie_mcp_execution_projection_owner;
CREATE POLICY mcp_original_execution_lock ON public.runs FOR UPDATE TO nessie_mcp_execution_projection_owner
 USING(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim' AND security.private_pa_runs_visible(id))
 WITH CHECK(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim' AND security.private_pa_runs_visible(id));
GRANT SELECT(id,organization_id,team_id,isolation_state,run_id,agent_id,project_id) ON public.tasks
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,deleted_at,parent_agent_id) ON public.agents
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,channel_id) ON public.threads TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,project_id,deleted_at,archived_at) ON public.channels
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,deleted_at) ON public.projects TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,channel_id) ON public.agent_bindings
 TO nessie_mcp_execution_projection_owner;
DO $parents$
DECLARE table_name text; helper text;
BEGIN
 FOR table_name,helper IN SELECT * FROM (VALUES('runs','runs'),('tasks','tasks'),('agents','agents'),
  ('threads','threads'),('channels','channels'),('projects','projects')) x LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION security.%I(uuid) TO nessie_mcp_execution_projection_owner','private_pa_'||helper||'_visible');
  EXECUTE format('CREATE POLICY mcp_original_executable_parent ON public.%I FOR SELECT TO nessie_mcp_execution_projection_owner
   USING(isolation_state=''active'' AND organization_id::text=security.verified_scope()->>''organizationId''
    AND team_id::text=security.verified_scope()->>''teamId'' AND security.verified_scope()->>''principalKind''=''user''
    AND security.verified_scope()->>''authorityKind''=''job_claim'' AND security.%I(id))',table_name,'private_pa_'||helper||'_visible');
 END LOOP;
END $parents$;
CREATE POLICY mcp_original_executable_parent ON public.agent_bindings FOR SELECT TO nessie_mcp_execution_projection_owner
 USING(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim'
  AND security.private_pa_agents_visible(agent_id) AND security.private_pa_channels_visible(channel_id));

-- Current original execution lifetime, defined before every SQL-language audience gate.
CREATE FUNCTION security.mcp_original_job_wall_clock(fields jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $clock$
 SELECT fields IS NOT NULL AND fields IS NOT DISTINCT FROM security.verified_team_frame()
  AND fields->>12='job_claim' AND fields->>9='user'
  AND (fields->>18)::bigint>extract(epoch FROM clock_timestamp())*1000
  AND EXISTS(SELECT 1 FROM security.job_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
   JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE c.id=(fields->>13)::uuid AND c.fence=fields->>14 AND c.organization_id::text=fields->>7
    AND c.team_id::text=fields->>8 AND c.principal_kind='user' AND c.principal_id=fields->>10
    AND c.subject_version::text=fields->>11 AND c.settled_at IS NULL AND b.revoked_at IS NULL
    AND c.lease_expires_at>clock_timestamp() AND c.admission_expires_at>clock_timestamp()
    AND c.admission_digest=c.nonce_digest AND b.expires_at>clock_timestamp())
$clock$;
ALTER FUNCTION security.mcp_original_job_wall_clock(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.mcp_original_job_wall_clock(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_original_job_wall_clock(jsonb) TO nessie_reference_guard_owner;


-- Permanent minted-reference provenance; a deleted opaque ref cannot be reused.
ALTER TABLE public.mcp_oauth_secret ADD COLUMN credential_mint_id uuid, ADD COLUMN credential_epoch uuid;
CREATE TABLE security.mcp_credential_origins (
 ref text PRIMARY KEY, mint_id uuid NOT NULL UNIQUE, organization_id uuid NOT NULL, team_id uuid NOT NULL,
 owner_user_id uuid NOT NULL, original_authority_kind text NOT NULL, original_authority_ref uuid NOT NULL,
 original_authority_fence text NOT NULL, subject_version bigint NOT NULL,
 source_authority_ref uuid, source_authority_fence text, source_kind text, source_ref uuid, source_generation bigint,
 uoa_subject text, uoa_token_version bigint, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE security.mcp_credential_use_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, team_id uuid NOT NULL,
 effective_user_id uuid NOT NULL, original_authority_kind text NOT NULL, original_authority_ref uuid NOT NULL,
 original_authority_fence text NOT NULL, subject_version bigint NOT NULL,
 source_authority_ref uuid, source_authority_fence text, source_kind text, source_ref uuid, source_generation bigint,
 uoa_subject text, uoa_token_version bigint, instance_id uuid NOT NULL, credential_ref text NOT NULL,
 credential_mint_id uuid NOT NULL, credential_epoch uuid NOT NULL, credential_owner_id uuid NOT NULL,
 credential_audience text NOT NULL, credential_placement_id uuid, selection_kind text NOT NULL, selection_id uuid,
 trigger_id uuid, trigger_authority_ref uuid, trigger_authority_fence text, trigger_generation bigint,
 trigger_health_revision integer, execution_run_id uuid, execution_token_digest text, issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL, CHECK(selection_kind IN ('user_override','principal_override','instance_default'))
);
DO $private$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['mcp_credential_origins','mcp_credential_use_receipts'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT ON security.%I TO nessie_reference_guard_owner',table_name);
  EXECUTE format('CREATE POLICY fixed_original_metadata ON security.%I TO nessie_reference_guard_owner USING(true) WITH CHECK(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',table_name,'table','PRIVATE_AUTHORITY');
 END LOOP;
END $private$;
GRANT SELECT(id,organization_id,team_id,principal_kind,principal_id,subject_version,authorizer_user_id,mode,
 source_kind,source_ref,source_generation,grant_fence,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
 uoa_subject,uoa_token_version,expires_at,revoked_at) ON security.source_authority_grants TO nessie_reference_guard_owner;
CREATE POLICY original_mcp_source_metadata ON security.source_authority_grants FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT EXECUTE ON FUNCTION security.source_authority_active(uuid,text,uuid,uuid,text,text,text)
 TO nessie_reference_guard_owner;
GRANT SELECT(credential_mint_id,credential_epoch) ON public.mcp_oauth_secret TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,instance_id,principal_type,principal_id,credential_ref)
 ON public.mcp_server_credential_overrides TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,target_channel_id,scope_project_id,source_authority_ref,
 source_authority_fence,source_authority_generation,health_revision,status,enabled)
 ON public.agent_triggers TO nessie_reference_guard_owner;
GRANT SELECT(id,project_id) ON public.channels TO nessie_reference_guard_owner;
CREATE POLICY original_mcp_selection_metadata ON public.mcp_server_credential_overrides FOR SELECT
 TO nessie_reference_guard_owner USING(true);

CREATE FUNCTION security.mcp_original_use_source() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE s jsonb:=security.require_team_scope(); b jsonb; g record;
BEGIN
 IF s->>'principalKind'<>'user' OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR s->>'authorityKind' NOT IN ('human_session','job_claim') THEN
  RAISE EXCEPTION 'Original human MCP source required' USING ERRCODE='42501'; END IF;
 IF s->>'authorityKind'='human_session' THEN
  b:=security.session_source_metadata(s);
  IF b IS NULL OR (b->>'expires_at')::timestamptz<=clock_timestamp() THEN
   RAISE EXCEPTION 'Original MCP session expired' USING ERRCODE='42501'; END IF;
  RETURN s||jsonb_build_object('uoaSubject',b->>'uoa_subject','uoaTokenVersion',b->>'uoa_token_version');
 END IF;
 IF NOT security.mcp_original_job_wall_clock(security.verified_team_frame()) THEN
  RAISE EXCEPTION 'Original MCP job lifetime refused' USING ERRCODE='42501'; END IF;
 SELECT id,mode,source_kind,source_ref,source_generation,grant_fence,uoa_subject,uoa_token_version INTO g
 FROM security.source_authority_grants WHERE id=(s->>'sourceAuthorityRef')::uuid
  AND grant_fence=s->>'sourceAuthorityFence' AND organization_id::text=s->>'organizationId'
  AND team_id::text=s->>'teamId' AND principal_kind='user' AND principal_id=s->>'principalId'
  AND authorizer_user_id::text=s->>'principalId' AND subject_version::text=s->>'subjectVersion'
  AND mode<>'mechanical' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
 IF g.id IS NULL OR NOT security.source_authority_active(g.id,g.grant_fence,(s->>'organizationId')::uuid,
  (s->>'teamId')::uuid,'user',s->>'principalId',s->>'subjectVersion') THEN
  RAISE EXCEPTION 'Original MCP execution source refused' USING ERRCODE='42501'; END IF;
 RETURN s||jsonb_build_object('sourceKind',g.source_kind,'sourceRef',g.source_ref,'sourceGeneration',g.source_generation,
  'uoaSubject',g.uoa_subject,'uoaTokenVersion',g.uoa_token_version);
END $source$;

CREATE FUNCTION security.capture_mcp_credential_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $mint$
DECLARE s jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.credential_mint_id IS DISTINCT FROM OLD.credential_mint_id
   OR NEW.credential_epoch IS DISTINCT FROM OLD.credential_epoch THEN
   RAISE EXCEPTION 'MCP mint and epoch are server owned' USING ERRCODE='23514'; END IF;
  IF NEW.ciphertext IS NOT DISTINCT FROM OLD.ciphertext AND NEW.iv IS NOT DISTINCT FROM OLD.iv
   AND NEW.auth_tag IS NOT DISTINCT FROM OLD.auth_tag THEN RETURN NEW; END IF;
 END IF;
 s:=security.mcp_original_use_source();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 s:=security.mcp_original_use_source();
 IF TG_OP='UPDATE' THEN
   IF OLD.owner_user_id::text IS DISTINCT FROM s->>'principalId' OR OLD.credential_mint_id IS NULL THEN
    RAISE EXCEPTION 'Original credential writer required' USING ERRCODE='42501'; END IF;
  NEW.credential_epoch:=gen_random_uuid();
  RETURN NEW;
 END IF;
 s:=security.mcp_original_use_source();
 IF NEW.owner_user_id::text IS DISTINCT FROM s->>'principalId'
  OR NEW.credential_mint_id IS NOT NULL OR NEW.credential_epoch IS NOT NULL THEN
  RAISE EXCEPTION 'Original credential mint refused' USING ERRCODE='42501'; END IF;
 NEW.credential_mint_id:=gen_random_uuid(); NEW.credential_epoch:=gen_random_uuid();
 INSERT INTO security.mcp_credential_origins(ref,mint_id,organization_id,team_id,owner_user_id,
  original_authority_kind,original_authority_ref,original_authority_fence,subject_version,
  source_authority_ref,source_authority_fence,source_kind,source_ref,source_generation,uoa_subject,uoa_token_version)
 VALUES(NEW.ref,NEW.credential_mint_id,NEW.organization_id,NEW.team_id,NEW.owner_user_id,
  s->>'authorityKind',(s->>'authorityRef')::uuid,s->>'authorityFence',(s->>'subjectVersion')::bigint,
  (s->>'sourceAuthorityRef')::uuid,s->>'sourceAuthorityFence',s->>'sourceKind',(s->>'sourceRef')::uuid,
  (s->>'sourceGeneration')::bigint,s->>'uoaSubject',(s->>'uoaTokenVersion')::bigint);
 RETURN NEW;
END $mint$;
CREATE TRIGGER isolation_025_original_credential_generation BEFORE INSERT OR UPDATE ON public.mcp_oauth_secret
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_generation();
-- A historical unproved reference is closed even to its claimed owner. A new
-- mint is captured before the INSERT policy is checked; no caller flag admits it.
CREATE FUNCTION security.mcp_original_mint_visible(target_ref text,mint uuid,epoch uuid,org uuid,team uuid,owner_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $visible$
 SELECT epoch IS NOT NULL AND EXISTS(SELECT 1 FROM security.mcp_credential_origins o
  WHERE o.ref=target_ref AND o.mint_id=mint AND o.organization_id=org AND o.team_id=team AND o.owner_user_id=owner_id
   AND org::text=security.verified_scope()->>'organizationId' AND team::text=security.verified_scope()->>'teamId'
   AND security.verified_scope()->>'principalKind'='user'
   AND (security.verified_scope()->>'authorityKind'<>'job_claim'
     OR security.mcp_original_job_wall_clock(security.verified_team_frame()))
   AND (owner_id::text=security.verified_scope()->>'principalId' OR security.mcp_secret_visible(target_ref))
   AND (security.verified_scope()->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000)
$visible$;
CREATE POLICY mcp_original_mint_proof ON public.mcp_oauth_secret AS RESTRICTIVE TO nessie_runtime
 USING(security.mcp_original_mint_visible(ref,credential_mint_id,credential_epoch,organization_id,team_id,owner_user_id))
 WITH CHECK(security.mcp_original_mint_visible(
  ref,credential_mint_id,credential_epoch,organization_id,team_id,owner_user_id));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_secret',jsonb_build_object('ref',ref),'MCP_ORIGINAL_MINT_UNPROVEN'
 FROM public.mcp_oauth_secret WHERE credential_mint_id IS NULL OR credential_epoch IS NULL;

-- An ordinary scoped content read, reduced to exact canonical IDs. The
-- metadata owner receives no queue payload or private content column grant.
CREATE FUNCTION security.mcp_original_execution_context() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
DECLARE s jsonb:=security.require_team_scope(); p jsonb; actor uuid; parents record;
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original executable claim required' USING ERRCODE='42501'; END IF;
 SELECT payload,authorizer_user_id INTO p,actor FROM public.queue_jobs
  WHERE claim_receipt_id=(s->>'authorityRef')::uuid AND claim_fence=s->>'authorityFence'
   AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
   AND status='processing' AND locked_until>clock_timestamp() AND topic='run.execute'
   AND source_authority_ref::text=s->>'sourceAuthorityRef' AND source_authority_fence=s->>'sourceAuthorityFence';
 IF p IS NULL OR actor::text IS DISTINCT FROM s->>'principalId' OR jsonb_typeof(p)<>'object'
  OR NOT p ?& ARRAY['actorContext','agentId','messageId','runId','taskId','threadId']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('actorContext','agentId','messageId','runId',
   'taskId','threadId','principalUserId','interactive','batchMessageIds','resumedByUserId','parentPlanId','parentPlanStepId',
   'parentWorkflowRunId','parentWorkflowStepRunId','promptOverride','preparedToolCalls','deepCrmContinuation'))
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['agentId','messageId','runId','taskId','threadId']) k
    WHERE jsonb_typeof(p->k) IS DISTINCT FROM 'string' OR COALESCE(p->>k,'')='')
  OR jsonb_typeof(p->'actorContext') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p->'actorContext'->'actor') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p->'actorContext'->'tenant') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p->'actorContext'->'actionContext') IS DISTINCT FROM 'object'
  OR COALESCE(p->'actorContext'->'actionContext'->>'requestId','')=''
  OR COALESCE(p->'actorContext'->'actor'->>'actorType','') NOT IN ('user','agent')
  OR jsonb_typeof(p->'actorContext'->'actor'->'actorId') IS DISTINCT FROM 'string'
  OR (p->'actorContext'->'actor'->>'actorType'='user'
    AND p->'actorContext'->'actor'->>'actorId' IS DISTINCT FROM s->>'principalId')
  OR (p->'actorContext'->'actor'->>'actorType'='agent'
    AND p->'actorContext'->'actor'->>'actorId' IS DISTINCT FROM p->>'agentId')
  OR (p->'actorContext'->'actionContext'->>'effectiveUserId' IS NOT NULL
    AND p->'actorContext'->'actionContext'->>'effectiveUserId' IS DISTINCT FROM s->>'principalId')
  OR (p->>'principalUserId' IS NOT NULL AND p->>'principalUserId' IS DISTINCT FROM s->>'principalId')
  OR p->'actorContext'->'tenant'->>'organizationId' IS DISTINCT FROM s->>'organizationId'
  OR (p->'actorContext'->'tenant'->>'teamId' IS NOT NULL
    AND p->'actorContext'->'tenant'->>'teamId' IS DISTINCT FROM s->>'teamId') THEN
  RAISE EXCEPTION 'Original executable grammar refused' USING ERRCODE='42501'; END IF;
 SELECT a.id AS agent_id,c.id AS channel_id,c.project_id,r.id AS run_id,r.trigger_id,(p->>'taskId')::uuid AS task_id,r.thread_id,
  encode(public.digest(r.executor_token::text,'sha256'),'hex') AS executor_digest INTO parents
 FROM public.runs r JOIN public.tasks t ON t.id=(p->>'taskId')::uuid AND t.run_id=r.id AND t.agent_id=r.agent_id
  JOIN public.agents a ON a.id=r.agent_id JOIN public.threads h ON h.id=r.thread_id
  JOIN public.channels c ON c.id=h.channel_id JOIN public.projects j ON j.id=c.project_id
 WHERE r.id=(p->>'runId')::uuid AND r.agent_id=(p->>'agentId')::uuid AND r.thread_id=(p->>'threadId')::uuid
  AND r.organization_id::text=s->>'organizationId' AND r.team_id::text=s->>'teamId'
  AND r.isolation_state='active' AND r.status='running' AND r.cancel_requested_at IS NULL
  AND r.executor_token IS NOT NULL AND (r.principal_user_id IS NULL OR r.principal_user_id::text=s->>'principalId')
  AND t.organization_id=r.organization_id AND t.team_id=r.team_id AND t.isolation_state='active'
  AND (t.project_id IS NULL OR t.project_id=c.project_id)
  AND a.organization_id=r.organization_id AND a.team_id=r.team_id AND a.isolation_state='active' AND a.deleted_at IS NULL
  AND h.organization_id=r.organization_id AND h.team_id=r.team_id AND h.isolation_state='active'
  AND c.organization_id=r.organization_id AND c.team_id=r.team_id AND c.isolation_state='active'
  AND c.deleted_at IS NULL AND c.archived_at IS NULL AND j.deleted_at IS NULL AND j.isolation_state='active'
  AND j.organization_id=r.organization_id AND j.team_id=r.team_id
  AND (p->'actorContext'->'tenant'->>'projectId' IS NULL
    OR p->'actorContext'->'tenant'->>'projectId'=j.id::text)
  AND (p->'actorContext'->'tenant'->>'channelId' IS NULL
    OR p->'actorContext'->'tenant'->>'channelId'=c.id::text)
  AND security.private_pa_runs_visible(r.id) AND security.private_pa_tasks_visible(t.id)
  AND EXISTS(WITH RECURSIVE ancestry AS (
   SELECT a.id,a.parent_agent_id,ARRAY[a.id] AS seen
   UNION ALL SELECT parent.id,parent.parent_agent_id,x.seen||parent.id FROM ancestry x
    JOIN public.agents parent ON parent.id=x.parent_agent_id WHERE cardinality(x.seen)<16
     AND NOT parent.id=ANY(x.seen) AND parent.organization_id=r.organization_id AND parent.team_id=r.team_id
     AND parent.isolation_state='active' AND parent.deleted_at IS NULL)
   SELECT 1 FROM ancestry x JOIN public.agent_bindings b ON b.agent_id=x.id AND b.channel_id=c.id
    WHERE b.organization_id=r.organization_id AND b.team_id=r.team_id AND b.isolation_state='active') FOR SHARE OF r;
 IF parents.run_id IS NULL OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original executable ancestry refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('agentId',parents.agent_id,'channelId',parents.channel_id,'projectId',parents.project_id,
  'runId',parents.run_id,'triggerId',parents.trigger_id,'taskId',parents.task_id,'threadId',parents.thread_id,
  'executorDigest',parents.executor_digest);
END $execution$;
ALTER FUNCTION security.mcp_original_execution_context() OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.mcp_original_execution_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_original_execution_context() TO nessie_reference_guard_owner;

CREATE FUNCTION security.mcp_selected_original_credential(instance uuid,requested_ref text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $selected$
DECLARE s jsonb:=security.mcp_original_use_source(); i record; selected record; secret record;
 context jsonb; agent uuid; channel uuid; project uuid; valid_api_key boolean;
BEGIN
 SELECT id,organization_id,team_id,catalog_entry_id,scope_type,scope_id,credential_ref INTO i
 FROM public.mcp_server_instances WHERE id=instance AND isolation_state='active'
  AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
  AND security.private_pa_mcp_server_instances_visible(id);
 IF i.id IS NULL THEN RAISE EXCEPTION 'Original MCP instance refused' USING ERRCODE='42501'; END IF;
 SELECT api_key_configuration_valid INTO valid_api_key FROM public.mcp_catalog_entries WHERE id=i.catalog_entry_id;
 IF s->>'authorityKind'='job_claim' THEN
  context:=security.mcp_original_execution_context(); agent:=(context->>'agentId')::uuid;
  channel:=(context->>'channelId')::uuid; project:=(context->>'projectId')::uuid;
 ELSIF i.scope_type='channel' THEN
  channel:=i.scope_id; SELECT project_id INTO project FROM public.channels WHERE id=channel;
 ELSIF i.scope_type='project' THEN project:=i.scope_id; END IF;
 SELECT id,credential_ref,principal_type INTO selected FROM public.mcp_server_credential_overrides
 WHERE instance_id=i.id AND organization_id=i.organization_id AND team_id=i.team_id AND isolation_state='active'
  AND ((principal_type='user' AND principal_id::text=s->>'principalId') OR (valid_api_key AND (
   (principal_type='agent' AND principal_id=agent) OR (principal_type='channel' AND principal_id=channel)
   OR (principal_type='team' AND principal_id=i.team_id) OR (principal_type='project' AND principal_id=project)
   OR (principal_type='organization' AND principal_id=i.organization_id))))
 ORDER BY CASE principal_type WHEN 'user' THEN 1 WHEN 'agent' THEN 2 WHEN 'channel' THEN 3
  WHEN 'team' THEN 4 WHEN 'project' THEN 5 WHEN 'organization' THEN 6 END LIMIT 1;
 IF selected.id IS NULL AND i.scope_type<>'user' AND NOT COALESCE(valid_api_key,false) THEN
  RAISE EXCEPTION 'Personal override required' USING ERRCODE='42501'; END IF;
 IF requested_ref IS DISTINCT FROM COALESCE(selected.credential_ref,i.credential_ref) THEN
  RAISE EXCEPTION 'Actual credential selection required' USING ERRCODE='42501'; END IF;
 SELECT t.ref,t.credential_mint_id,t.credential_epoch,t.owner_user_id,t.credential_audience,t.credential_placement_id
 INTO secret FROM public.mcp_oauth_secret t JOIN security.mcp_credential_origins o ON o.ref=t.ref
  AND o.mint_id=t.credential_mint_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
  AND o.owner_user_id=t.owner_user_id WHERE t.ref=requested_ref AND t.isolation_state='active'
  AND t.organization_id=i.organization_id AND t.team_id=i.team_id AND t.credential_epoch IS NOT NULL
  AND security.mcp_secret_visible(t.ref)
  AND ((t.credential_audience='private' AND t.owner_user_id::text=s->>'principalId'
   AND (i.scope_type='user' AND i.scope_id=t.owner_user_id OR selected.principal_type='user'))
   OR (t.credential_audience='mcp_api_key' AND t.credential_placement_id=i.id AND valid_api_key
    AND i.scope_type NOT IN ('user','system')));
 IF secret.ref IS NULL THEN RAISE EXCEPTION 'Original credential audience refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('credentialMintId',secret.credential_mint_id,'credentialEpoch',secret.credential_epoch,
  'credentialOwnerId',secret.owner_user_id,'credentialAudience',secret.credential_audience,
  'credentialPlacementId',secret.credential_placement_id,'selectionKind',CASE WHEN selected.id IS NULL THEN 'instance_default'
   WHEN selected.principal_type='user' THEN 'user_override' ELSE 'principal_override' END,
  'selectionId',selected.id,'execution',context);
END $selected$;

CREATE FUNCTION security.capture_original_mcp_credential_use(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb; selected jsonb; receipt_id uuid:=gen_random_uuid(); trigger_id uuid:=(input->>'triggerId')::uuid;
 trigger_row public.agent_triggers; grant_row record;
BEGIN
 IF jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['instanceId','credentialRef']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE k NOT IN ('instanceId','credentialRef','triggerId')) THEN
  RAISE EXCEPTION 'Closed MCP use capture required' USING ERRCODE='42501'; END IF;
 s:=security.mcp_original_use_source();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 s:=security.mcp_original_use_source();
 selected:=security.mcp_selected_original_credential((input->>'instanceId')::uuid,input->>'credentialRef');
 s:=security.mcp_original_use_source();
 IF trigger_id IS NOT NULL THEN
  SELECT id,source_authority_ref,source_authority_fence,source_authority_generation,health_revision
  INTO trigger_row.id,trigger_row.source_authority_ref,trigger_row.source_authority_fence,
   trigger_row.source_authority_generation,trigger_row.health_revision
  FROM public.agent_triggers WHERE id=trigger_id AND organization_id::text=s->>'organizationId'
   AND team_id::text=s->>'teamId' AND isolation_state='active' AND security.private_pa_agent_triggers_visible(id);
  SELECT id,grant_fence INTO grant_row FROM security.source_authority_grants
   WHERE id=trigger_row.source_authority_ref AND grant_fence=trigger_row.source_authority_fence
    AND mode='configured' AND source_kind='agent_trigger' AND source_ref=trigger_id
    AND source_generation=trigger_row.source_authority_generation AND principal_kind='user'
    AND principal_id=s->>'principalId' AND authorizer_user_id::text=s->>'principalId'
    AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
    AND subject_version::text=s->>'subjectVersion' AND revoked_at IS NULL
    AND security.source_authority_active(id,grant_fence,organization_id,team_id,principal_kind,principal_id,subject_version::text);
  IF grant_row.id IS NULL OR (s->>'authorityKind'='job_claim' AND (
   selected->'execution'->>'triggerId' IS DISTINCT FROM trigger_id::text
   OR s->>'sourceAuthorityRef' IS DISTINCT FROM grant_row.id::text
   OR s->>'sourceAuthorityFence' IS DISTINCT FROM grant_row.grant_fence)) THEN
   RAISE EXCEPTION 'Original configured trigger required' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO security.mcp_credential_use_receipts(id,organization_id,team_id,effective_user_id,
  original_authority_kind,original_authority_ref,original_authority_fence,subject_version,
  source_authority_ref,source_authority_fence,source_kind,source_ref,source_generation,uoa_subject,uoa_token_version,
  instance_id,credential_ref,credential_mint_id,credential_epoch,credential_owner_id,credential_audience,
  credential_placement_id,selection_kind,selection_id,trigger_id,trigger_authority_ref,trigger_authority_fence,
  trigger_generation,trigger_health_revision,execution_run_id,execution_token_digest,expires_at)
 VALUES(receipt_id,(s->>'organizationId')::uuid,(s->>'teamId')::uuid,(s->>'principalId')::uuid,
  s->>'authorityKind',(s->>'authorityRef')::uuid,s->>'authorityFence',(s->>'subjectVersion')::bigint,
  (s->>'sourceAuthorityRef')::uuid,s->>'sourceAuthorityFence',s->>'sourceKind',(s->>'sourceRef')::uuid,
  (s->>'sourceGeneration')::bigint,s->>'uoaSubject',(s->>'uoaTokenVersion')::bigint,
  (input->>'instanceId')::uuid,input->>'credentialRef',(selected->>'credentialMintId')::uuid,
  (selected->>'credentialEpoch')::uuid,(selected->>'credentialOwnerId')::uuid,selected->>'credentialAudience',
  (selected->>'credentialPlacementId')::uuid,selected->>'selectionKind',(selected->>'selectionId')::uuid,
  trigger_id,trigger_row.source_authority_ref,trigger_row.source_authority_fence,
  trigger_row.source_authority_generation,trigger_row.health_revision,(selected->'execution'->>'runId')::uuid,
  selected->'execution'->>'executorDigest',clock_timestamp()+interval '5 minutes');
 RETURN jsonb_build_object('useReceiptId',receipt_id,'instanceId',input->>'instanceId','credentialRef',input->>'credentialRef',
  'credentialMintId',selected->>'credentialMintId','credentialEpoch',selected->>'credentialEpoch','triggerId',trigger_id);
END $capture$;

CREATE FUNCTION security.original_mcp_use_receipt(target uuid) RETURNS security.mcp_credential_use_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $receipt$
DECLARE s jsonb:=security.mcp_original_use_source(); r security.mcp_credential_use_receipts; selected jsonb;
BEGIN
 SELECT * INTO r FROM security.mcp_credential_use_receipts WHERE id=target
  AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
  AND effective_user_id::text=s->>'principalId' AND original_authority_kind=s->>'authorityKind'
  AND original_authority_ref::text=s->>'authorityRef' AND original_authority_fence=s->>'authorityFence'
  AND subject_version::text=s->>'subjectVersion' AND expires_at>clock_timestamp()
  AND source_authority_ref IS NOT DISTINCT FROM (s->>'sourceAuthorityRef')::uuid
  AND source_authority_fence IS NOT DISTINCT FROM s->>'sourceAuthorityFence'
  AND uoa_subject IS NOT DISTINCT FROM s->>'uoaSubject'
  AND uoa_token_version IS NOT DISTINCT FROM (s->>'uoaTokenVersion')::bigint;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Original MCP receipt refused' USING ERRCODE='42501'; END IF;
 selected:=security.mcp_selected_original_credential(r.instance_id,r.credential_ref);
 s:=security.mcp_original_use_source();
 IF r.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original MCP receipt expired after lock' USING ERRCODE='42501'; END IF;
 IF r.credential_mint_id::text IS DISTINCT FROM selected->>'credentialMintId'
  OR r.credential_epoch::text IS DISTINCT FROM selected->>'credentialEpoch'
  OR r.credential_audience IS DISTINCT FROM selected->>'credentialAudience'
  OR r.credential_placement_id IS DISTINCT FROM (selected->>'credentialPlacementId')::uuid
  OR r.selection_kind IS DISTINCT FROM selected->>'selectionKind'
  OR r.selection_id IS DISTINCT FROM (selected->>'selectionId')::uuid
  OR r.execution_run_id IS DISTINCT FROM (selected->'execution'->>'runId')::uuid
  OR r.execution_token_digest IS DISTINCT FROM selected->'execution'->>'executorDigest' THEN
  RAISE EXCEPTION 'Original selected credential changed' USING ERRCODE='42501'; END IF;
 IF r.trigger_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.agent_triggers t
  WHERE t.id=r.trigger_id AND t.organization_id=r.organization_id AND t.team_id=r.team_id
   AND t.isolation_state='active' AND t.source_authority_ref=r.trigger_authority_ref
   AND t.source_authority_fence=r.trigger_authority_fence AND (
    (t.enabled AND t.status::text='active' AND t.source_authority_generation=r.trigger_generation
      AND t.health_revision=r.trigger_health_revision) OR EXISTS(
     SELECT 1 FROM security.mcp_health_terminal_permits p WHERE p.backend_pid=pg_backend_pid()
      AND p.full_xid=pg_current_xact_id() AND p.use_receipt_id=r.id AND p.expires_at>clock_timestamp()
      AND p.paused_at IS NOT NULL AND p.final_generation=t.source_authority_generation
      AND p.final_health_revision=t.health_revision AND NOT t.enabled
      AND t.status::text='needs_reauthorization' AND t.health_reason='connector_credential_rejected'))) THEN
  RAISE EXCEPTION 'Original trigger revision changed' USING ERRCODE='42501'; END IF;
 RETURN r;
END $receipt$;
CREATE FUNCTION security.assert_original_mcp_credential_use(target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $assert$
BEGIN
 PERFORM security.original_mcp_use_receipt(target); RETURN true;
END $assert$;

ALTER TABLE public.agent_trigger_mcp_dependencies ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid,
 ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN use_receipt_id uuid,
 ADD COLUMN credential_mint_id uuid, ADD COLUMN credential_epoch uuid, ADD COLUMN effective_user_id uuid,
 ADD COLUMN original_authority_kind text, ADD COLUMN original_authority_ref uuid,
 ADD COLUMN original_authority_fence text, ADD COLUMN original_subject_version bigint;
ALTER TABLE public.mcp_credential_failures ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid, ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed',
 ADD COLUMN use_receipt_id uuid, ADD COLUMN credential_mint_id uuid, ADD COLUMN credential_epoch uuid,
 ADD COLUMN effective_user_id uuid, ADD COLUMN original_authority_kind text, ADD COLUMN original_authority_ref uuid,
 ADD COLUMN original_authority_fence text, ADD COLUMN original_subject_version bigint;
ALTER TABLE public.agent_trigger_mcp_dependencies DROP CONSTRAINT agent_trigger_mcp_dependencies_pkey;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT agent_trigger_mcp_dependencies_pkey PRIMARY KEY(id);
CREATE UNIQUE INDEX mcp_trigger_dependency_original_epoch
 ON public.agent_trigger_mcp_dependencies(trigger_id,instance_id,credential_epoch);
ALTER TABLE public.mcp_credential_failures DROP CONSTRAINT mcp_credential_failures_pkey;
ALTER TABLE public.mcp_credential_failures ADD CONSTRAINT mcp_credential_failures_pkey PRIMARY KEY(id);
CREATE UNIQUE INDEX mcp_failure_original_epoch
 ON public.mcp_credential_failures(instance_id,credential_ref,credential_epoch);
ALTER TABLE public.agent_app_connection_requests ADD COLUMN recovery_use_receipt_id uuid,
 ADD COLUMN recovery_credential_epoch uuid;
CREATE UNIQUE INDEX mcp_recovery_card_original_epoch ON public.agent_app_connection_requests
 (organization_id,team_id,origin_run_id,mcp_instance_id,recovery_credential_epoch)
 WHERE isolation_state='active' AND recovery_credential_epoch IS NOT NULL;

-- Old caller refs and launchOrigin JSON do not prove actual credential use.
DO $history$
DECLARE table_name text; primary_column text; model_name text;
BEGIN
 FOR table_name,primary_column,model_name IN SELECT * FROM (VALUES
  ('agent_trigger_mcp_dependencies','id','AgentTriggerMcpDependency'),
  ('mcp_credential_failures','id','McpCredentialFailure')) x LOOP
  EXECUTE format('UPDATE public.%I SET isolation_state=''quarantined''',table_name);
  EXECUTE format('INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
   SELECT %L,jsonb_build_object(%L,%I,''instanceId'',instance_id),''MCP_ACTUAL_CREDENTIAL_USE_UNPROVEN'' FROM public.%I',
   table_name,primary_column,primary_column,table_name);
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE public.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO nessie_runtime',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_original_use_floor CHECK(
   isolation_state IN (''active'',''sealed'',''quarantined'') AND (isolation_state<>''active'' OR (
    organization_id IS NOT NULL AND team_id IS NOT NULL AND use_receipt_id IS NOT NULL
    AND credential_mint_id IS NOT NULL AND credential_epoch IS NOT NULL AND effective_user_id IS NOT NULL
    AND original_authority_kind IN (''human_session'',''job_claim'') AND original_authority_ref IS NOT NULL
    AND original_authority_fence IS NOT NULL AND original_subject_version IS NOT NULL)))',table_name);
  EXECUTE format('CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.%I
   FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner(''organization_id'',''team_id'','''')',table_name);
  EXECUTE format('CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.%I
   FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata(%L)',table_name,
   primary_column||',instance_id,credential_ref,credential_mint_id,credential_epoch,organization_id,team_id,isolation_state');
  EXECUTE format('CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public.%I
   FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key(%L)',table_name,
   'id');
  EXECUTE format('CREATE INDEX %I ON public.%I(organization_id,team_id) WHERE isolation_state=''active''',
   'iso39_'||table_name||'_owner',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_actual_use_receipt FOREIGN KEY(use_receipt_id)
   REFERENCES security.mcp_credential_use_receipts(id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_actual_credential_mint FOREIGN KEY(credential_mint_id)
   REFERENCES security.mcp_credential_origins(mint_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_actual_team FOREIGN KEY(team_id,organization_id)
   REFERENCES public.teams(id,organization_id) DEFERRABLE INITIALLY DEFERRED NOT VALID',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column)
   VALUES('public',table_name,'table',model_name,'T','organization_id','team_id');
 END LOOP;
END $history$;
UPDATE public.agent_app_connection_requests SET isolation_state='quarantined'
 WHERE recovery_credential_ref IS NOT NULL;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'agent_app_connection_requests',jsonb_build_object('id',id),'MCP_RECOVERY_ORIGINAL_USE_UNPROVEN'
 FROM public.agent_app_connection_requests WHERE recovery_credential_ref IS NOT NULL;

CREATE FUNCTION security.mcp_captured_credential_visible(receipt uuid,instance uuid,target_ref text,mint uuid,epoch uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $visible$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM security.mcp_credential_use_receipts r CROSS JOIN original
  JOIN security.mcp_credential_origins o ON o.ref=r.credential_ref AND o.mint_id=r.credential_mint_id
   AND o.organization_id=r.organization_id AND o.team_id=r.team_id AND o.owner_user_id=r.credential_owner_id
  WHERE r.id=receipt AND r.instance_id=instance AND r.credential_ref=target_ref
   AND (mint IS NULL OR r.credential_mint_id=mint) AND r.credential_epoch=epoch AND s->>'principalKind'='user'
   AND r.organization_id::text=s->>'organizationId' AND r.team_id::text=s->>'teamId'
   AND (s->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000
   AND (s->>'authorityKind'<>'job_claim' OR security.mcp_original_job_wall_clock(security.verified_team_frame()))
   AND security.private_pa_mcp_server_instances_visible(r.instance_id)
   AND ((r.credential_audience='private' AND r.credential_owner_id::text=s->>'principalId')
    OR (r.credential_audience='mcp_api_key' AND r.credential_placement_id=r.instance_id
     AND EXISTS(SELECT 1 FROM public.mcp_server_instances i JOIN public.mcp_catalog_entries c ON c.id=i.catalog_entry_id
      WHERE i.id=r.instance_id AND i.organization_id=r.organization_id AND i.team_id=r.team_id
       AND i.isolation_state='active' AND i.scope_type NOT IN ('user','system') AND c.isolation_state='active'
       AND c.api_key_configuration_valid AND c.visibility='public' AND c.status='published')))),false)
$visible$;
CREATE POLICY original_mcp_recovery ON public.mcp_credential_failures TO nessie_runtime
 USING(isolation_state='active' AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,
  credential_ref,credential_mint_id,credential_epoch))
 WITH CHECK(isolation_state='active' AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,
  credential_ref,credential_mint_id,credential_epoch));
CREATE POLICY original_mcp_recovery ON public.agent_trigger_mcp_dependencies TO nessie_runtime
 USING(isolation_state='active' AND security.private_pa_agent_triggers_visible(trigger_id)
  AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,credential_ref,credential_mint_id,credential_epoch))
 WITH CHECK(isolation_state='active' AND security.private_pa_agent_triggers_visible(trigger_id)
  AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,credential_ref,credential_mint_id,credential_epoch));
CREATE POLICY original_mcp_recovery ON public.agent_app_connection_requests AS RESTRICTIVE TO nessie_runtime
 USING(recovery_credential_ref IS NULL OR security.mcp_captured_credential_visible(recovery_use_receipt_id,
  mcp_instance_id,recovery_credential_ref,NULL,recovery_credential_epoch))
 WITH CHECK(recovery_credential_ref IS NULL OR security.mcp_captured_credential_visible(recovery_use_receipt_id,
  mcp_instance_id,recovery_credential_ref,NULL,recovery_credential_epoch));

CREATE FUNCTION security.capture_mcp_recovery_original_use() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE r security.mcp_credential_use_receipts; current_revision integer; s jsonb; context jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 IF TG_TABLE_NAME='agent_app_connection_requests' THEN
  IF NEW.recovery_credential_ref IS NULL THEN
   IF NEW.recovery_use_receipt_id IS NOT NULL OR NEW.recovery_credential_epoch IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected recovery provenance' USING ERRCODE='23514'; END IF;
   RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' THEN
   IF NEW.recovery_use_receipt_id IS DISTINCT FROM OLD.recovery_use_receipt_id
    OR NEW.recovery_credential_epoch IS DISTINCT FROM OLD.recovery_credential_epoch
    OR NEW.recovery_credential_ref IS DISTINCT FROM OLD.recovery_credential_ref
    OR NEW.mcp_instance_id IS DISTINCT FROM OLD.mcp_instance_id THEN
    RAISE EXCEPTION 'Recovery original use is immutable' USING ERRCODE='23514'; END IF;
   RETURN NEW;
  END IF;
  r:=security.original_mcp_use_receipt(NEW.recovery_use_receipt_id);
  context:=security.mcp_original_execution_context();
  IF r.original_authority_kind<>'job_claim' OR NEW.requested_by_user_id IS DISTINCT FROM r.effective_user_id
   OR NEW.mcp_instance_id IS DISTINCT FROM r.instance_id OR NEW.recovery_credential_ref IS DISTINCT FROM r.credential_ref
   OR NEW.origin_run_id::text IS DISTINCT FROM context->>'runId' OR NEW.thread_id::text IS DISTINCT FROM context->>'threadId'
   OR NEW.agent_id::text IS DISTINCT FROM context->>'agentId'
   OR (NEW.recovery_credential_epoch IS NOT NULL AND NEW.recovery_credential_epoch<>r.credential_epoch) THEN
   RAISE EXCEPTION 'Original recovery destination required' USING ERRCODE='42501'; END IF;
  NEW.recovery_credential_epoch:=r.credential_epoch; RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='mcp_credential_failures' AND TG_OP='UPDATE' THEN
  IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Credential rejection epoch is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 r:=security.original_mcp_use_receipt(NEW.use_receipt_id);
 IF NEW.instance_id IS DISTINCT FROM r.instance_id OR NEW.credential_ref IS DISTINCT FROM r.credential_ref
  OR (NEW.credential_mint_id IS NOT NULL AND NEW.credential_mint_id<>r.credential_mint_id)
  OR (NEW.credential_epoch IS NOT NULL AND NEW.credential_epoch<>r.credential_epoch)
  OR (NEW.effective_user_id IS NOT NULL AND NEW.effective_user_id<>r.effective_user_id)
  OR (NOT (TG_TABLE_NAME='agent_trigger_mcp_dependencies' AND TG_OP='UPDATE') AND (
     (NEW.original_authority_kind IS NOT NULL AND NEW.original_authority_kind<>r.original_authority_kind)
  OR (NEW.original_authority_ref IS NOT NULL AND NEW.original_authority_ref<>r.original_authority_ref)
  OR (NEW.original_authority_fence IS NOT NULL AND NEW.original_authority_fence<>r.original_authority_fence)
  OR (NEW.original_subject_version IS NOT NULL AND NEW.original_subject_version<>r.subject_version))) THEN
  RAISE EXCEPTION 'Original selected credential required' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='agent_trigger_mcp_dependencies' THEN
  SELECT health_revision INTO current_revision FROM public.agent_triggers WHERE id=NEW.trigger_id
   AND source_authority_ref=r.trigger_authority_ref AND source_authority_fence=r.trigger_authority_fence
   AND organization_id=r.organization_id AND team_id=r.team_id AND isolation_state='active';
  IF r.trigger_id IS DISTINCT FROM NEW.trigger_id OR current_revision IS NULL
   OR (NEW.paused_health_revision IS NOT NULL AND NEW.paused_health_revision<>current_revision
    AND NOT EXISTS(SELECT 1 FROM security.mcp_health_terminal_permits p WHERE p.backend_pid=pg_backend_pid()
     AND p.full_xid=pg_current_xact_id() AND p.use_receipt_id=r.id AND p.trigger_id=r.trigger_id
     AND p.paused_at IS NULL AND p.expires_at>clock_timestamp() AND p.initial_health_revision=current_revision
     AND NEW.paused_health_revision=p.initial_health_revision+1)) THEN
   RAISE EXCEPTION 'Original trigger health revision required' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_TABLE_NAME='agent_trigger_mcp_dependencies' AND TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-ARRAY['use_receipt_id','paused_health_revision']) IS DISTINCT FROM
   (to_jsonb(OLD)-ARRAY['use_receipt_id','paused_health_revision']) OR OLD.trigger_id IS DISTINCT FROM r.trigger_id
   OR OLD.instance_id<>r.instance_id OR OLD.credential_ref<>r.credential_ref
   OR OLD.credential_mint_id<>r.credential_mint_id OR OLD.credential_epoch<>r.credential_epoch THEN
   RAISE EXCEPTION 'Original dependency epoch and source are immutable' USING ERRCODE='23514'; END IF;
  NEW.use_receipt_id:=OLD.use_receipt_id; RETURN NEW;
 END IF;
 NEW.credential_mint_id:=r.credential_mint_id; NEW.credential_epoch:=r.credential_epoch;
 NEW.effective_user_id:=r.effective_user_id; NEW.original_authority_kind:=r.original_authority_kind;
 NEW.original_authority_ref:=r.original_authority_ref; NEW.original_authority_fence:=r.original_authority_fence;
 NEW.original_subject_version:=r.subject_version;
 IF TG_TABLE_NAME='mcp_credential_failures' THEN NEW.failed_at:=clock_timestamp(); END IF;
 RETURN NEW;
END $capture$;
CREATE TRIGGER isolation_020_original_use BEFORE INSERT OR UPDATE ON public.agent_trigger_mcp_dependencies
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_recovery_original_use();
CREATE TRIGGER isolation_020_original_use BEFORE INSERT OR UPDATE ON public.mcp_credential_failures
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_recovery_original_use();
CREATE TRIGGER isolation_020_original_recovery_use BEFORE INSERT OR UPDATE ON public.agent_app_connection_requests
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_recovery_original_use();

-- Quarantined histories are retained; only proved active ownership cascades.
ALTER TABLE public.agent_trigger_mcp_dependencies DROP CONSTRAINT agent_trigger_mcp_dependencies_trigger_id_fkey,
 DROP CONSTRAINT agent_trigger_mcp_dependencies_instance_id_fkey;
ALTER TABLE public.mcp_credential_failures DROP CONSTRAINT mcp_credential_failures_instance_id_fkey;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT agent_trigger_mcp_dependencies_trigger_id_fkey
 FOREIGN KEY(trigger_id) REFERENCES public.agent_triggers(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT agent_trigger_mcp_dependencies_instance_id_fkey
 FOREIGN KEY(instance_id) REFERENCES public.mcp_server_instances(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.mcp_credential_failures ADD CONSTRAINT mcp_credential_failures_instance_id_fkey
 FOREIGN KEY(instance_id) REFERENCES public.mcp_server_instances(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT iso39_trigger_original_tuple
 FOREIGN KEY(trigger_id,organization_id,team_id,isolation_state)
 REFERENCES public.agent_triggers(id,organization_id,team_id,isolation_state) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT iso39_instance_original_tuple
 FOREIGN KEY(instance_id,organization_id,team_id,isolation_state)
 REFERENCES public.mcp_server_instances(id,organization_id,team_id,isolation_state) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.mcp_credential_failures ADD CONSTRAINT iso39_instance_original_tuple
 FOREIGN KEY(instance_id,organization_id,team_id,isolation_state)
 REFERENCES public.mcp_server_instances(id,organization_id,team_id,isolation_state) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;

-- One exact rejection may retire its own configured source at commit. This is
-- backend/xid metadata, never a replacement source, session or content grant.
CREATE TABLE security.mcp_health_terminal_permits (
 backend_pid integer NOT NULL, full_xid xid8 NOT NULL, use_receipt_id uuid NOT NULL,
 organization_id uuid NOT NULL, team_id uuid NOT NULL, effective_user_id uuid NOT NULL,
 subject_version bigint NOT NULL, claim_ref uuid NOT NULL, claim_fence text NOT NULL,
 source_authority_ref uuid NOT NULL, source_authority_fence text NOT NULL, trigger_id uuid NOT NULL,
 credential_mint_id uuid NOT NULL, credential_epoch uuid NOT NULL, execution_run_id uuid NOT NULL,
 execution_token_digest text NOT NULL, initial_generation bigint NOT NULL, initial_health_revision integer NOT NULL,
 expires_at timestamptz NOT NULL, final_generation bigint, final_health_revision integer, paused_at timestamptz,
 PRIMARY KEY(backend_pid,full_xid,use_receipt_id), UNIQUE(backend_pid,full_xid,trigger_id)
);
ALTER TABLE security.mcp_health_terminal_permits OWNER TO nessie_data_owner;
ALTER TABLE security.mcp_health_terminal_permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.mcp_health_terminal_permits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.mcp_health_terminal_permits FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON security.mcp_health_terminal_permits TO nessie_reference_guard_owner;
GRANT SELECT ON security.mcp_health_terminal_permits TO nessie_scope_verifier;
CREATE POLICY fixed_original_metadata ON security.mcp_health_terminal_permits TO nessie_reference_guard_owner
 USING(true) WITH CHECK(true);
CREATE POLICY exact_terminal_verifier ON security.mcp_health_terminal_permits FOR SELECT TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','mcp_health_terminal_permits','table','PRIVATE_AUTHORITY');
GRANT SELECT(health_reason,health_revision) ON public.agent_triggers TO nessie_reference_guard_owner,nessie_scope_verifier;
GRANT EXECUTE ON FUNCTION security.verified_team_frame() TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,use_receipt_id,instance_id,credential_ref,
 credential_mint_id,credential_epoch) ON public.mcp_credential_failures TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,trigger_id,instance_id,credential_ref,
 credential_mint_id,credential_epoch,paused_health_revision) ON public.agent_trigger_mcp_dependencies
 TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,recovery_use_receipt_id,recovery_credential_epoch,
 recovery_credential_ref,mcp_instance_id,origin_run_id,thread_id,agent_id,requested_by_user_id,status,expires_at)
 ON public.agent_app_connection_requests TO nessie_reference_guard_owner;
CREATE POLICY original_mcp_terminal_metadata ON public.mcp_credential_failures FOR SELECT TO nessie_reference_guard_owner USING(true);
CREATE POLICY original_mcp_terminal_metadata ON public.agent_trigger_mcp_dependencies FOR SELECT TO nessie_reference_guard_owner USING(true);
CREATE POLICY original_mcp_terminal_metadata ON public.agent_app_connection_requests FOR SELECT TO nessie_reference_guard_owner USING(true);

CREATE FUNCTION security.configured_source_terminal_commit_permitted(grant_id uuid,fence text,source jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
DECLARE f jsonb:=security.verified_team_frame(); p security.mcp_health_terminal_permits;
BEGIN
 IF NOT security.mcp_original_job_wall_clock(f) OR source->>'kind'<>'agent_trigger'
  OR COALESCE((source->>'active')::boolean,true) THEN RETURN false; END IF;
 SELECT t.* INTO p FROM security.mcp_health_terminal_permits t WHERE t.backend_pid=pg_backend_pid()
  AND t.full_xid=pg_current_xact_id() AND t.source_authority_ref=grant_id AND t.source_authority_fence=fence
  AND t.organization_id::text=f->>7 AND t.team_id::text=f->>8 AND t.effective_user_id::text=f->>10
  AND t.subject_version::text=f->>11 AND t.claim_ref::text=f->>13 AND t.claim_fence=f->>14
  AND t.expires_at>clock_timestamp() AND t.paused_at IS NOT NULL
  AND t.trigger_id::text=source->>'id' AND t.final_generation::text=source->>'generation'
  AND t.organization_id::text=source->>'organizationId' AND t.team_id::text=source->>'teamId'
  AND t.source_authority_ref::text=source->>'sourceAuthorityRef' AND t.source_authority_fence=source->>'sourceAuthorityFence';
 RETURN p.use_receipt_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.agent_triggers t
  WHERE t.id=p.trigger_id AND t.organization_id=p.organization_id AND t.team_id=p.team_id AND t.isolation_state='active'
   AND t.source_authority_ref=p.source_authority_ref AND t.source_authority_fence=p.source_authority_fence
   AND t.source_authority_generation=p.final_generation AND t.health_revision=p.final_health_revision
   AND NOT t.enabled AND t.status::text='needs_reauthorization' AND t.health_reason='connector_credential_rejected');
END $permit$;
ALTER FUNCTION security.configured_source_terminal_commit_permitted(uuid,text,jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.configured_source_terminal_commit_permitted(uuid,text,jsonb) FROM PUBLIC;

CREATE FUNCTION security.prepare_original_mcp_trigger_pause(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $prepare$
DECLARE s jsonb:=security.require_team_scope(); r security.mcp_credential_use_receipts;
 p security.mcp_health_terminal_permits; context jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 r:=security.original_mcp_use_receipt(target);
 IF r.original_authority_kind<>'job_claim' OR r.trigger_id IS NULL
  OR r.source_kind<>'agent_trigger' OR r.source_ref IS DISTINCT FROM r.trigger_id
  OR r.source_authority_ref IS DISTINCT FROM r.trigger_authority_ref
  OR r.source_authority_fence IS DISTINCT FROM r.trigger_authority_fence
  OR r.source_generation IS DISTINCT FROM r.trigger_generation THEN
  RAISE EXCEPTION 'Original rejected trigger execution required' USING ERRCODE='42501'; END IF;
 context:=security.mcp_original_execution_context();
 IF context->>'triggerId' IS DISTINCT FROM r.trigger_id::text
  OR context->>'runId' IS DISTINCT FROM r.execution_run_id::text
  OR context->>'executorDigest' IS DISTINCT FROM r.execution_token_digest THEN
  RAISE EXCEPTION 'Original trigger execution changed' USING ERRCODE='42501'; END IF;
 INSERT INTO security.mcp_health_terminal_permits(backend_pid,full_xid,use_receipt_id,organization_id,team_id,
  effective_user_id,subject_version,claim_ref,claim_fence,source_authority_ref,source_authority_fence,trigger_id,
  credential_mint_id,credential_epoch,execution_run_id,execution_token_digest,initial_generation,initial_health_revision,expires_at)
 VALUES(pg_backend_pid(),pg_current_xact_id(),r.id,r.organization_id,r.team_id,r.effective_user_id,r.subject_version,
  r.original_authority_ref,r.original_authority_fence,r.source_authority_ref,r.source_authority_fence,r.trigger_id,
  r.credential_mint_id,r.credential_epoch,r.execution_run_id,r.execution_token_digest,r.trigger_generation,r.trigger_health_revision,
  LEAST(r.expires_at,to_timestamp((s->>'expiresAt')::numeric/1000))) ON CONFLICT DO NOTHING;
 SELECT * INTO p FROM security.mcp_health_terminal_permits WHERE backend_pid=pg_backend_pid()
  AND full_xid=pg_current_xact_id() AND use_receipt_id=r.id AND expires_at>clock_timestamp();
 IF p.use_receipt_id IS NULL OR p.credential_mint_id<>r.credential_mint_id OR p.credential_epoch<>r.credential_epoch
  OR p.execution_token_digest<>r.execution_token_digest THEN
  RAISE EXCEPTION 'Original transaction permit refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('triggerId',r.trigger_id,'healthRevision',r.trigger_health_revision+1,
  'reason','connector_credential_rejected','status','needs_reauthorization');
END $prepare$;

CREATE FUNCTION security.capture_original_mcp_trigger_pause() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $pause$
DECLARE s jsonb; p security.mcp_health_terminal_permits; r security.mcp_credential_use_receipts; context jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NEW.enabled IS NOT DISTINCT FROM OLD.enabled AND NEW.status IS NOT DISTINCT FROM OLD.status
  AND NEW.health_reason IS NOT DISTINCT FROM OLD.health_reason AND NEW.health_revision IS NOT DISTINCT FROM OLD.health_revision
  AND NEW.source_authority_generation IS NOT DISTINCT FROM OLD.source_authority_generation THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 IF s->>'authorityKind'<>'job_claim' OR NEW.health_reason IS DISTINCT FROM 'connector_credential_rejected' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 SELECT * INTO p FROM security.mcp_health_terminal_permits WHERE backend_pid=pg_backend_pid()
  AND full_xid=pg_current_xact_id() AND trigger_id=OLD.id AND paused_at IS NULL AND expires_at>clock_timestamp();
 IF p.use_receipt_id IS NULL THEN RAISE EXCEPTION 'Original rejection transaction required' USING ERRCODE='42501'; END IF;
 r:=security.original_mcp_use_receipt(p.use_receipt_id); context:=security.mcp_original_execution_context();
 IF NOT OLD.enabled OR OLD.status::text<>'active' OR NEW.enabled OR NEW.status::text<>'needs_reauthorization'
  OR OLD.health_revision<>p.initial_health_revision OR NEW.health_revision<>p.initial_health_revision+1
  OR OLD.source_authority_generation<>p.initial_generation OR NEW.source_authority_generation<>p.initial_generation+1
  OR (to_jsonb(NEW)-ARRAY['enabled','status','health_reason','health_detail','health_revision','source_authority_generation','updated_at'])
   IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['enabled','status','health_reason','health_detail','health_revision','source_authority_generation','updated_at'])
  -- A rejection keeps its first immutable receipt. Another genuine use of
  -- those same bytes must prove its own source and the original audience.
  OR NOT EXISTS(SELECT 1 FROM public.mcp_credential_failures f WHERE
    f.organization_id=r.organization_id AND f.team_id=r.team_id AND f.isolation_state='active'
    AND f.instance_id=r.instance_id AND f.credential_ref=r.credential_ref
    AND f.credential_mint_id=r.credential_mint_id AND f.credential_epoch=r.credential_epoch
    AND security.mcp_captured_credential_visible(f.use_receipt_id,f.instance_id,
     f.credential_ref,f.credential_mint_id,f.credential_epoch))
  OR NOT EXISTS(SELECT 1 FROM public.agent_trigger_mcp_dependencies d WHERE d.trigger_id=r.trigger_id
    AND d.instance_id=r.instance_id AND d.credential_mint_id=r.credential_mint_id AND d.credential_epoch=r.credential_epoch
    AND d.organization_id=r.organization_id AND d.team_id=r.team_id AND d.isolation_state='active'
    AND d.paused_health_revision=p.initial_health_revision+1)
  OR NOT EXISTS(SELECT 1 FROM public.agent_app_connection_requests c WHERE c.recovery_use_receipt_id=r.id
    AND c.organization_id=r.organization_id AND c.team_id=r.team_id AND c.isolation_state='active'
    AND c.recovery_credential_ref=r.credential_ref AND c.recovery_credential_epoch=r.credential_epoch
    AND c.mcp_instance_id=r.instance_id AND c.origin_run_id=r.execution_run_id AND c.expires_at>clock_timestamp()
    AND c.thread_id::text=context->>'threadId' AND c.agent_id::text=context->>'agentId'
    AND c.requested_by_user_id=r.effective_user_id AND c.status::text='offered') THEN
  RAISE EXCEPTION 'Exact rejection and recovery effects required before pause' USING ERRCODE='42501'; END IF;
 UPDATE security.mcp_health_terminal_permits SET final_generation=NEW.source_authority_generation,
  final_health_revision=NEW.health_revision,paused_at=clock_timestamp()
 WHERE backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id() AND use_receipt_id=r.id
  AND paused_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Original rejection lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $pause$;
CREATE TRIGGER isolation_075_original_rejection BEFORE UPDATE ON public.agent_triggers
 FOR EACH ROW EXECUTE FUNCTION security.capture_original_mcp_trigger_pause();

-- Runs as the ordinary original content caller. No table mutation privilege
-- is added to the metadata owner; the capture trigger proves this transition.
CREATE FUNCTION security.pause_original_mcp_trigger(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $final$
DECLARE metadata jsonb; changed uuid;
BEGIN
 metadata:=security.prepare_original_mcp_trigger_pause(target);
 UPDATE public.agent_triggers SET enabled=false,status='needs_reauthorization',
  health_reason='connector_credential_rejected',health_detail='The connector rejected its credential.',
  health_revision=(metadata->>'healthRevision')::integer,updated_at=clock_timestamp()
 WHERE id=(metadata->>'triggerId')::uuid AND enabled AND status::text='active'
  AND health_revision=(metadata->>'healthRevision')::integer-1 RETURNING id INTO changed;
 IF changed IS NULL THEN
  PERFORM security.assert_original_mcp_credential_use(target);
  IF NOT EXISTS(SELECT 1 FROM public.agent_triggers WHERE id=(metadata->>'triggerId')::uuid AND NOT enabled
    AND status::text='needs_reauthorization' AND health_reason='connector_credential_rejected'
    AND health_revision=(metadata->>'healthRevision')::integer) THEN
   RAISE EXCEPTION 'Original terminal revision refused' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM security.assert_original_mcp_credential_use(target);
 RETURN metadata;
END $final$;

CREATE FUNCTION security.recheck_original_mcp_terminal_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
BEGIN
 IF NEW.paused_at IS NOT NULL THEN PERFORM security.original_mcp_use_receipt(NEW.use_receipt_id); END IF;
 RETURN NULL;
END $commit$;
CREATE CONSTRAINT TRIGGER original_mcp_terminal_commit AFTER INSERT OR UPDATE ON security.mcp_health_terminal_permits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_mcp_terminal_commit();

-- Main's120000/123000 producers add private built-in inventories after core32.
-- Preserve their personal doorway while closing typed Team/subject lineage.
CREATE OR REPLACE FUNCTION public.assert_agent_todo_principal_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $todo$
DECLARE s jsonb; personal boolean; slug text; kind text; template_owner uuid; home_key text; home_type text;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 IF NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR (NEW.principal_user_id IS NOT NULL AND (s->>'principalKind'<>'user'
   OR NEW.principal_user_id::text IS DISTINCT FROM s->>'principalId')) THEN
  RAISE EXCEPTION 'agent_todo_original_principal_required' USING ERRCODE='23514'; END IF;
 SELECT (agent_kind='personal_assistant' OR system_slug IS NOT NULL),system_slug,agent_kind::text
 INTO personal,slug,kind FROM public.agents WHERE id=NEW.agent_id AND organization_id=NEW.organization_id
  AND team_id=NEW.team_id AND isolation_state='active';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.principal_user_id IS DISTINCT FROM OLD.principal_user_id
  OR NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
  OR NEW.team_id IS DISTINCT FROM OLD.team_id) THEN
  RAISE EXCEPTION 'agent_todo_scope_immutable' USING ERRCODE='23514'; END IF;
 IF personal<>(NEW.principal_user_id IS NOT NULL) THEN
  RAISE EXCEPTION 'agent_todo_principal_required' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='agent_todos' THEN
  IF NEW.template_id IS NOT NULL THEN
   SELECT principal_user_id INTO template_owner FROM public.agent_todo_templates WHERE id=NEW.template_id
    AND agent_id=NEW.agent_id AND organization_id=NEW.organization_id AND team_id=NEW.team_id AND isolation_state='active';
   IF NOT FOUND OR template_owner IS DISTINCT FROM NEW.principal_user_id THEN
    RAISE EXCEPTION 'agent_todo_template_scope_mismatch' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.principal_user_id IS NOT NULL AND NEW.thread_id IS NOT NULL THEN
   SELECT c.dm_key,c.system_channel_type::text INTO home_key,home_type FROM public.threads t
    JOIN public.channels c ON c.id=t.channel_id WHERE t.id=NEW.thread_id AND t.organization_id=NEW.organization_id
     AND t.team_id=NEW.team_id AND t.isolation_state='active' AND c.organization_id=NEW.organization_id
     AND c.team_id=NEW.team_id AND c.isolation_state='active';
   IF kind='personal_assistant' THEN
    IF home_type IS DISTINCT FROM 'personal_assistant'
     OR home_key IS DISTINCT FROM 'pa:'||NEW.organization_id||':'||NEW.principal_user_id THEN
     RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE='23514'; END IF;
   ELSE
    IF home_type IS DISTINCT FROM 'system_agent'
     OR home_key IS DISTINCT FROM 'gagent:'||slug||':'||NEW.organization_id||':'||NEW.principal_user_id THEN
     RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE='23514'; END IF;
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END $todo$;
ALTER FUNCTION public.assert_agent_todo_principal_scope() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION public.assert_agent_todo_principal_scope() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assert_agent_todo_principal_scope() TO nessie_runtime;
-- Main's trigger names ran before the canonical owner stamper. Exact Team
-- validation must see that original owner tuple, including omitted defaults.
DROP TRIGGER agent_todo_template_scope ON public.agent_todo_templates;
CREATE TRIGGER isolation_040_todo_principal BEFORE INSERT OR UPDATE ON public.agent_todo_templates
 FOR EACH ROW EXECUTE FUNCTION public.assert_agent_todo_principal_scope();
DROP TRIGGER agent_todo_scope ON public.agent_todos;
CREATE TRIGGER isolation_040_todo_principal BEFORE INSERT OR UPDATE ON public.agent_todos
 FOR EACH ROW EXECUTE FUNCTION public.assert_agent_todo_principal_scope();
-- The unscoped historical inventory of a shared built-in cannot become Team
-- content. Its missing original person remains closed until offline disposition.
DO $inventory$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['agent_todo_templates','agent_todos'] LOOP
  EXECUTE format('CREATE POLICY personal_todo_original_owner ON public.%1$I AS RESTRICTIVE TO nessie_runtime
   USING((principal_user_id IS NOT NULL AND security.verified_scope()->>''principalKind''=''user''
    AND principal_user_id::text=security.verified_scope()->>''principalId'') OR (principal_user_id IS NULL
    AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=%1$I.agent_id AND a.organization_id=%1$I.organization_id
     AND a.team_id=%1$I.team_id AND a.isolation_state=''active'' AND a.agent_kind<>''personal_assistant'' AND a.system_slug IS NULL)))
   WITH CHECK((principal_user_id IS NOT NULL AND security.verified_scope()->>''principalKind''=''user''
    AND principal_user_id::text=security.verified_scope()->>''principalId'') OR (principal_user_id IS NULL
    AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=%1$I.agent_id AND a.organization_id=%1$I.organization_id
     AND a.team_id=%1$I.team_id AND a.isolation_state=''active'' AND a.agent_kind<>''personal_assistant'' AND a.system_slug IS NULL)))',name);
  EXECUTE format('INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
   SELECT %L,jsonb_build_object(''id'',t.id),''PERSONAL_TODO_ORIGINAL_PRINCIPAL_UNPROVEN'' FROM public.%I t
    JOIN public.agents a ON a.id=t.agent_id WHERE t.isolation_state=''active'' AND t.principal_user_id IS NULL
    AND (a.agent_kind=''personal_assistant'' OR a.system_slug IS NOT NULL)',name,name);
 END LOOP;
END $inventory$;
GRANT SELECT(agent_kind,system_slug) ON public.agents TO nessie_reference_guard_owner;
GRANT SELECT(principal_user_id) ON public.agent_todo_templates,public.agent_todos TO nessie_reference_guard_owner;
ALTER TABLE public.agent_todo_templates DROP CONSTRAINT agent_todo_templates_principal_user_id_fkey;
ALTER TABLE public.agent_todo_templates ADD CONSTRAINT agent_todo_templates_principal_user_id_fkey
 FOREIGN KEY(principal_user_id) REFERENCES public.users(id) ON DELETE NO ACTION ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_todos DROP CONSTRAINT agent_todos_principal_user_id_fkey;
ALTER TABLE public.agent_todos ADD CONSTRAINT agent_todos_principal_user_id_fkey
 FOREIGN KEY(principal_user_id) REFERENCES public.users(id) ON DELETE NO ACTION ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;

CREATE OR REPLACE FUNCTION security.private_pa_lineage_visible(root_kind text,root_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $privacy$
 WITH RECURSIVE original AS (SELECT security.verified_scope() s),
 lineage(kind,node_id) AS (SELECT root_kind,root_id UNION
 SELECT p.kind,p.node_id FROM lineage n CROSS JOIN original CROSS JOIN LATERAL (
SELECT p.kind,p.node_id FROM public."agents" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."parent_agent_id"::uuid),('AgentLocalInferenceBinding'::text,t."local_inference_binding_id"::uuid),('Attachment'::text,t."avatar_attachment_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Agent' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_access_credentials" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentAccessCredential' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_browsers" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('CloudBrowserConnection'::text,t."connection_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentBrowser' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_cards" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('ExecutorContinuation'::text,t."executor_access_change_id"::uuid),('ExecutorContinuation'::text,t."executor_workspace_promotion_id"::uuid),('Message'::text,t."message_id"::uuid),('Message'::text,t."response_message_id"::uuid),('Run'::text,t."resumed_by_run_id"::uuid),('Run'::text,t."run_id"::uuid),('Run'::text,t."wait_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentCard' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_delegations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."coordinator_agent_id"::uuid),('Agent'::text,t."target_agent_id"::uuid),('AgentSpecialist'::text,t."relationship_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."continuation_run_id"::uuid),('Run'::text,t."parent_run_id"::uuid),('Run'::text,t."root_run_id"::uuid),('Run'::text,t."target_run_id"::uuid),('Thread'::text,t."return_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentDelegation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_local_inference_bindings" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('LocalInferenceHost'::text,t."host_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentLocalInferenceBinding' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_mailboxes" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentMailbox' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_mailbox_messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."actor_type"::text='agent' THEN t."actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."from_agent_id"::uuid),('Agent'::text,t."to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Plan'::text,t."plan_id"::uuid),('PlanStep'::text,t."plan_step_id"::uuid),('TaskSet'::text,t."task_set_id"::uuid),('Thread'::text,t."thread_id"::uuid),('WorkflowRun'::text,t."workflow_run_id"::uuid),('WorkflowStepRun'::text,t."workflow_step_run_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentMailboxMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_specialists" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."coordinator_agent_id"::uuid),('Agent'::text,t."specialist_agent_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentSpecialist' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_ticket_work" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('Executor'::text,t."executor_id"::uuid),('ExecutorStandingPolicy'::text,t."policy_id"::uuid),('Project'::text,t."project_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskEvent'::text,t."started_by_event_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTicketWork' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_todos" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTodoTemplate'::text,t."template_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('Run'::text,t."active_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTodo' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_todo_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Run'::text,t."proposed_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTodoTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_triggers" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Board'::text,t."scope_board_id"::uuid),('Channel'::text,t."target_channel_id"::uuid),('CommsEndpoint'::text,CASE WHEN t."scope_kind"::text='comms_endpoint' THEN t."scope_ref"::uuid ELSE NULL::uuid END),('Project'::text,t."scope_project_id"::uuid),('Thread'::text,t."target_thread_id"::uuid),('WorkflowInstallation'::text,t."workflow_installation_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTrigger' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_trigger_deliveries" t CROSS JOIN LATERAL (VALUES ('AgentTrigger'::text,t."trigger_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTriggerDelivery' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."approval_requests" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentAccessCredential'::text,t."agent_access_credential_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='ApprovalRequest' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."attachments" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."removed_by_agent_id"::uuid),('EmailMessage'::text,t."email_message_id"::uuid),('ExecutorCommand'::text,t."executor_command_id"::uuid),('KnowledgePage'::text,t."knowledge_page_id"::uuid),('Message'::text,t."message_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskComment'::text,t."task_comment_id"::uuid)) p(kind,node_id) WHERE n.kind='Attachment' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."boards" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Board' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."board_columns" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid)) p(kind,node_id) WHERE n.kind='BoardColumn' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."board_sources" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='BoardSource' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."browser_personal_access_grants" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('CloudBrowserSession'::text,t."session_id"::uuid),('Run'::text,t."run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='BrowserPersonalAccessGrant' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."budget_alerts" t CROSS JOIN LATERAL (VALUES ('Project'::text,CASE WHEN t."scope_type"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='BudgetAlert' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."calls" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."created_via_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='Call' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."channels" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Channel' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."cloud_browser_sessions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentBrowser'::text,t."agent_browser_id"::uuid),('CloudBrowserConnection'::text,t."connection_id"::uuid),('Run'::text,t."run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='CloudBrowserSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_conversations" t CROSS JOIN LATERAL (VALUES ('Thread'::text,t."agent_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsConversation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_endpoints" t CROSS JOIN LATERAL (VALUES ('Channel'::text,t."room_channel_id"::uuid),('MailboxConnection'::text,t."mailbox_connection_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsEndpoint' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."author_agent_id"::uuid),('CommsConversation'::text,t."conversation_id"::uuid),('CommsMessage'::text,t."reply_to_message_id"::uuid),('CommsStream'::text,t."stream_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_streams" t CROSS JOIN LATERAL (VALUES ('CommsEndpoint'::text,t."endpoint_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsStream' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboards" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Dashboard' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_data_sources" t CROSS JOIN LATERAL (VALUES ('DashboardDataset'::text,t."latest_dataset_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardDataSource' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_datasets" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."attachment_id"::uuid),('DashboardDataSource'::text,t."source_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardDataset' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_widgets" t CROSS JOIN LATERAL (VALUES ('Dashboard'::text,t."dashboard_id"::uuid),('DashboardDataSource'::text,t."source_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardWidget' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_widget_snapshots" t CROSS JOIN LATERAL (VALUES ('Dashboard'::text,t."dashboard_id"::uuid),('DashboardDataset'::text,t."dataset_id"::uuid),('DashboardWidget'::text,t."widget_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardWidgetSnapshot' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."email_conversations" t CROSS JOIN LATERAL (VALUES ('AgentMailbox'::text,t."mailbox_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='EmailConversation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."email_messages" t CROSS JOIN LATERAL (VALUES ('AgentMailbox'::text,t."mailbox_id"::uuid),('ApprovalRequest'::text,t."approval_id"::uuid),('EmailConversation'::text,t."conversation_id"::uuid),('Run'::text,t."sent_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='EmailMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."execution_environment_instances" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."launched_by_actor_type"::text='agent' THEN t."launched_by_actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('ExecutionEnvironmentTemplate'::text,t."template_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('WorkflowRun'::text,t."workflow_run_id"::uuid),('WorkflowStepRun'::text,t."workflow_step_run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutionEnvironmentInstance' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."execution_environment_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutionEnvironmentTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executors" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Executor' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_bindings" t CROSS JOIN LATERAL (VALUES ('AgentTicketWork'::text,t."ticket_work_id"::uuid),('Executor'::text,t."executor_id"::uuid),('ExecutorCapabilityRevision'::text,t."capability_revision_id"::uuid),('ExecutorConversationLease'::text,t."lease_id"::uuid),('ExecutorSession'::text,t."session_id"::uuid),('ExecutorStandingPolicy'::text,t."standing_policy_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorBinding' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_capability_revisions" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorCapabilityRevision' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_commands" t CROSS JOIN LATERAL (VALUES ('ExecutorBinding'::text,t."binding_id"::uuid),('ToolCall'::text,t."tool_call_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorCommand' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_continuations" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid),('ExecutorBinding'::text,t."binding_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorContinuation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_conversation_leases" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Executor'::text,t."executor_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Run'::text,t."launch_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorConversationLease' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_sessions" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_standing_policies" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorStandingPolicy' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."inference_resource_admissions" t CROSS JOIN LATERAL (VALUES ('LocalInferenceAttempt'::text,t."attempt_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='InferenceResourceAdmission' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."iterations" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Iteration' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_pages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('KnowledgePage'::text,t."parent_page_id"::uuid),('KnowledgePageVersion'::text,t."published_version_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid),('Project'::text,t."project_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_page_annotations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."author_type"::text='agent' THEN t."author_id"::uuid ELSE NULL::uuid END),('Agent'::text,CASE WHEN t."resolved_by_type"::text='agent' THEN t."resolved_by_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."delegated_by_agent_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid),('KnowledgePageAnnotation'::text,t."parent_id"::uuid),('KnowledgePageVersion'::text,t."anchor_version_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePageAnnotation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_page_versions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."author_type"::text='agent' THEN t."author_id"::uuid ELSE NULL::uuid END),('Attachment'::text,t."attachment_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePageVersion' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_spaces" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."owner_agent_id"::uuid),('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgeSpace' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."local_inference_attempts" t CROSS JOIN LATERAL (VALUES ('AgentLocalInferenceBinding'::text,t."binding_id"::uuid),('InferenceResourceAdmission'::text,t."resource_admission_id"::uuid),('LocalInferenceHost'::text,t."host_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='LocalInferenceAttempt' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."local_inference_hosts" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid)) p(kind,node_id) WHERE n.kind='LocalInferenceHost' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."mcp_catalog_entries" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."icon_attachment_id"::uuid)) p(kind,node_id) WHERE n.kind='McpCatalogEntry' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."mcp_server_instances" t CROSS JOIN LATERAL (VALUES ('Channel'::text,CASE WHEN t."scope_type"::text='channel' THEN t."scope_id"::uuid ELSE NULL::uuid END),('McpCatalogEntry'::text,t."catalog_entry_id"::uuid),('Project'::text,CASE WHEN t."scope_type"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='McpServerInstance' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Message' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."outcome_jobs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."lead_agent_id"::uuid),('Agent'::text,t."saved_lead_agent_id"::uuid),('OutcomeJobSetupRevision'::text,t."approved_setup_revision_id"::uuid),('OutcomeJobSetupRevision'::text,t."current_setup_revision_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."root_run_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='OutcomeJob' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."outcome_job_setup_revisions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."proposed_by_agent_id"::uuid),('AgentCard'::text,t."approval_card_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."proposed_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='OutcomeJobSetupRevision' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."personal_agent_core_overlays" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid)) p(kind,node_id) WHERE n.kind='PersonalAgentCoreOverlay' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."plans" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='Plan' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."plan_steps" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."assigned_agent_id"::uuid),('Plan'::text,t."plan_id"::uuid)) p(kind,node_id) WHERE n.kind='PlanStep' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."policy_rules" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."scope"::text='agent' THEN t."scope_id"::uuid ELSE NULL::uuid END),('Channel'::text,CASE WHEN t."scope"::text='channel' THEN t."scope_id"::uuid ELSE NULL::uuid END),('Project'::text,CASE WHEN t."scope"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END),('ToolRegistryEntry'::text,CASE WHEN t."scope"::text='tool' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='PolicyRule' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."projects" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."avatar_attachment_id"::uuid)) p(kind,node_id) WHERE n.kind='Project' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentDelegation'::text,t."delegation_invocation_id"::uuid),('AgentLocalInferenceBinding'::text,t."local_inference_binding_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('AgentTriggerDelivery'::text,t."trigger_delivery_id"::uuid),('InferenceResourceAdmission'::text,t."inference_resource_admission_id"::uuid),('LocalInferenceHost'::text,t."local_inference_host_id"::uuid),('Message'::text,t."reply_root_message_id"::uuid),('Message'::text,t."trigger_message_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."continuation_of_run_id"::uuid),('Run'::text,t."delegation_root_run_id"::uuid),('Run'::text,t."restart_of_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Run' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."run_checkpoints" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Run'::text,t."consumed_by_run_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='RunCheckpoint' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."run_document_sessions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Attachment'::text,t."attachment_id"::uuid),('KnowledgePage'::text,t."override_parent_page_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid),('KnowledgePage'::text,t."parent_page_id"::uuid),('KnowledgeSpace'::text,t."override_space_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid),('Run'::text,t."run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='RunDocumentSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."secrets" t CROSS JOIN LATERAL (VALUES ('Project'::text,CASE WHEN t."scope_type"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='Secret' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."tasks" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Agent'::text,t."assignee_agent_id"::uuid),('Board'::text,t."board_id"::uuid),('Iteration'::text,t."iteration_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."parent_task_id"::uuid),('TaskType'::text,t."type_id"::uuid)) p(kind,node_id) WHERE n.kind='Task' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_checklists" t CROSS JOIN LATERAL (VALUES ('AgentTodoTemplate'::text,t."source_template_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskChecklist' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_comments" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."author_agent_id"::uuid),('BoardSource'::text,t."source_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskComment' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_events" t CROSS JOIN LATERAL (VALUES ('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskEvent' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_field_definitions" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskFieldDefinition' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_labels" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('BoardSource'::text,t."source_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskLabel' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_sets" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."execution_agent_id"::uuid),('Attachment'::text,t."source_attachment_id"::uuid),('KnowledgePage'::text,t."output_page_id"::uuid),('KnowledgePageVersion'::text,t."source_version_id"::uuid),('Message'::text,t."origin_message_id"::uuid),('TaskSetItem'::text,t."current_item_id"::uuid),('Thread'::text,t."execution_thread_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskSet' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_set_attempts" t CROSS JOIN LATERAL (VALUES ('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskSetItem'::text,t."item_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskSetAttempt' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_set_items" t CROSS JOIN LATERAL (VALUES ('KnowledgePage'::text,t."output_page_id"::uuid),('TaskSet'::text,t."task_set_id"::uuid),('TaskSetAttempt'::text,t."current_attempt_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskSetItem' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_types" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskType' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."thoughts" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."owner_type"::text='agent' THEN t."owner_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,CASE WHEN t."audience_type"::text='channel' THEN t."audience_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,CASE WHEN t."audience_type"::text='project' THEN t."audience_id"::uuid ELSE NULL::uuid END),('Project'::text,t."project_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Thought' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."threads" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='Thread' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."tool_calls" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('ExecutorBinding'::text,t."executor_binding_id"::uuid),('Run'::text,t."run_id"::uuid),('ToolCall'::text,t."parent_tool_call_id"::uuid)) p(kind,node_id) WHERE n.kind='ToolCall' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."tool_registry_entries" t CROSS JOIN LATERAL (VALUES ('McpServerInstance'::text,t."mcp_instance_id"::uuid)) p(kind,node_id) WHERE n.kind='ToolRegistryEntry' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."voice_sessions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Message'::text,t."transcript_message_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='VoiceSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_installations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('WorkflowTemplate'::text,t."workflow_template_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowInstallation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."retried_by_actor_type"::text='agent' THEN t."retried_by_actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,CASE WHEN t."started_by_actor_type"::text='agent' THEN t."started_by_actor_id"::uuid ELSE NULL::uuid END),('AgentTrigger'::text,t."trigger_id"::uuid),('AgentTriggerDelivery'::text,t."trigger_delivery_id"::uuid),('Channel'::text,t."origin_channel_id"::uuid),('Message'::text,t."origin_message_id"::uuid),('Message'::text,t."reply_root_message_id"::uuid),('Plan'::text,t."plan_id"::uuid),('PlanStep'::text,t."plan_step_id"::uuid),('Run'::text,t."parent_run_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid),('WorkflowInstallation'::text,t."installation_id"::uuid),('WorkflowRun'::text,t."retried_from_workflow_run_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowRun' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_step_runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."assigned_agent_id"::uuid),('Run'::text,t."agent_run_id"::uuid),('Task'::text,t."task_id"::uuid),('WorkflowRun'::text,t."workflow_run_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowStepRun' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='WorkflowTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT 'Agent'::text,t."agent_id"::uuid FROM public."agent_bindings" t WHERE n.kind='Channel' AND t."channel_id"=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active'
 UNION ALL
SELECT 'Agent'::text,t."agent_id"::uuid FROM public."agent_core_documents" t WHERE n.kind='KnowledgePage' AND t."page_id"=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active'
 UNION ALL
SELECT 'PersonalAgentCoreOverlay'::text,t."id"::uuid FROM public."personal_agent_core_overlays" t WHERE n.kind='KnowledgePage' AND t."page_id"=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active'
 ) p)
 SELECT s IS NOT NULL AND (SELECT count(*)<=10000 FROM lineage) AND NOT EXISTS(
 SELECT 1 FROM lineage n WHERE NOT CASE n.kind
 WHEN 'Agent' THEN EXISTS(SELECT 1 FROM public."agents" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND ((t."agent_kind"<>'personal_assistant' AND t."visibility"<>'private') OR (s->>'principalKind'='user' AND t."owner_user_id"::text=s->>'principalId')))
 WHEN 'AgentAccessCredential' THEN EXISTS(SELECT 1 FROM public."agent_access_credentials" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentBrowser' THEN EXISTS(SELECT 1 FROM public."agent_browsers" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t."principal_user_id" IS NULL OR (s->>'principalKind'='user' AND t."principal_user_id"::text=s->>'principalId')))
 WHEN 'AgentCard' THEN EXISTS(SELECT 1 FROM public."agent_cards" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentDelegation' THEN EXISTS(SELECT 1 FROM public."agent_delegations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentLocalInferenceBinding' THEN EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentMailbox' THEN EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentMailboxMessage' THEN EXISTS(SELECT 1 FROM public."agent_mailbox_messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentSpecialist' THEN EXISTS(SELECT 1 FROM public."agent_specialists" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTicketWork' THEN EXISTS(SELECT 1 FROM public."agent_ticket_work" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTodo' THEN EXISTS(SELECT 1 FROM public."agent_todos" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND ((t.principal_user_id IS NOT NULL AND s->>'principalKind'='user'
  AND t.principal_user_id::text=s->>'principalId') OR (t.principal_user_id IS NULL
  AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=t.agent_id AND a.organization_id=t.organization_id
   AND a.team_id=t.team_id AND a.isolation_state='active' AND a.agent_kind<>'personal_assistant' AND a.system_slug IS NULL))))
 WHEN 'AgentTodoTemplate' THEN EXISTS(SELECT 1 FROM public."agent_todo_templates" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND ((t.principal_user_id IS NOT NULL AND s->>'principalKind'='user'
  AND t.principal_user_id::text=s->>'principalId') OR (t.principal_user_id IS NULL
  AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=t.agent_id AND a.organization_id=t.organization_id
   AND a.team_id=t.team_id AND a.isolation_state='active' AND a.agent_kind<>'personal_assistant' AND a.system_slug IS NULL))))
 WHEN 'AgentTrigger' THEN EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTriggerDelivery' THEN EXISTS(SELECT 1 FROM public."agent_trigger_deliveries" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ApprovalRequest' THEN EXISTS(SELECT 1 FROM public."approval_requests" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Attachment' THEN EXISTS(SELECT 1 FROM public."attachments" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Board' THEN EXISTS(SELECT 1 FROM public."boards" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BoardColumn' THEN EXISTS(SELECT 1 FROM public."board_columns" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BoardSource' THEN EXISTS(SELECT 1 FROM public."board_sources" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BrowserPersonalAccessGrant' THEN EXISTS(SELECT 1 FROM public."browser_personal_access_grants" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BudgetAlert' THEN EXISTS(SELECT 1 FROM public."budget_alerts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Call' THEN EXISTS(SELECT 1 FROM public."calls" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Channel' THEN EXISTS(SELECT 1 FROM public."channels" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CloudBrowserConnection' THEN EXISTS(SELECT 1 FROM public."cloud_browser_connections" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t."scope"<>'user' OR (s->>'principalKind'='user' AND t."user_id"::text=s->>'principalId')))
 WHEN 'CloudBrowserSession' THEN EXISTS(SELECT 1 FROM public."cloud_browser_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsConversation' THEN EXISTS(SELECT 1 FROM public."comms_conversations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsEndpoint' THEN EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsMessage' THEN EXISTS(SELECT 1 FROM public."comms_messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsStream' THEN EXISTS(SELECT 1 FROM public."comms_streams" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Dashboard' THEN EXISTS(SELECT 1 FROM public."dashboards" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardDataSource' THEN EXISTS(SELECT 1 FROM public."dashboard_data_sources" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardDataset' THEN EXISTS(SELECT 1 FROM public."dashboard_datasets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardWidget' THEN EXISTS(SELECT 1 FROM public."dashboard_widgets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardWidgetSnapshot' THEN EXISTS(SELECT 1 FROM public."dashboard_widget_snapshots" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'EmailConversation' THEN EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'EmailMessage' THEN EXISTS(SELECT 1 FROM public."email_messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutionEnvironmentInstance' THEN EXISTS(SELECT 1 FROM public."execution_environment_instances" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutionEnvironmentTemplate' THEN EXISTS(SELECT 1 FROM public."execution_environment_templates" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Executor' THEN EXISTS(SELECT 1 FROM public."executors" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorBinding' THEN EXISTS(SELECT 1 FROM public."executor_bindings" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorCapabilityRevision' THEN EXISTS(SELECT 1 FROM public."executor_capability_revisions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorCommand' THEN EXISTS(SELECT 1 FROM public."executor_commands" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorContinuation' THEN EXISTS(SELECT 1 FROM public."executor_continuations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorConversationLease' THEN EXISTS(SELECT 1 FROM public."executor_conversation_leases" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorSession' THEN EXISTS(SELECT 1 FROM public."executor_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorStandingPolicy' THEN EXISTS(SELECT 1 FROM public."executor_standing_policies" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'InferenceResourceAdmission' THEN EXISTS(SELECT 1 FROM public."inference_resource_admissions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Iteration' THEN EXISTS(SELECT 1 FROM public."iterations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgePage' THEN EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgePageAnnotation' THEN EXISTS(SELECT 1 FROM public."knowledge_page_annotations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgePageVersion' THEN EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgeSpace' THEN EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'LocalInferenceAttempt' THEN EXISTS(SELECT 1 FROM public."local_inference_attempts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'LocalInferenceHost' THEN EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'MailboxConnection' THEN EXISTS(SELECT 1 FROM public."mailbox_connections" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t."owner_user_id" IS NULL OR (s->>'principalKind'='user' AND t."owner_user_id"::text=s->>'principalId')))
 WHEN 'McpCatalogEntry' THEN EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active') OR (t.isolation_state='active' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=s->>'organizationId') AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')) AND (t.visibility='public' AND t.status='published' OR (s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')))
 WHEN 'McpServerInstance' THEN EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t.scope_type<>'user' OR (s->>'principalKind'='user' AND t.scope_id::text=s->>'principalId')))
 WHEN 'Message' THEN EXISTS(SELECT 1 FROM public."messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'OutcomeJob' THEN EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'OutcomeJobSetupRevision' THEN EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'PersonalAgentCoreOverlay' THEN EXISTS(SELECT 1 FROM public."personal_agent_core_overlays" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (s->>'principalKind'='user' AND t."user_id"::text=s->>'principalId'))
 WHEN 'Plan' THEN EXISTS(SELECT 1 FROM public."plans" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'PlanStep' THEN EXISTS(SELECT 1 FROM public."plan_steps" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'PolicyRule' THEN EXISTS(SELECT 1 FROM public."policy_rules" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active') OR (t.isolation_state='active' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=s->>'organizationId') AND t.data_kind IN ('ORG_ACCESS_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')) AND true)
 WHEN 'Project' THEN EXISTS(SELECT 1 FROM public."projects" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Run' THEN EXISTS(SELECT 1 FROM public."runs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'RunCheckpoint' THEN EXISTS(SELECT 1 FROM public."run_checkpoints" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'RunDocumentSession' THEN EXISTS(SELECT 1 FROM public."run_document_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Secret' THEN EXISTS(SELECT 1 FROM public."secrets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Task' THEN EXISTS(SELECT 1 FROM public."tasks" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskChecklist' THEN EXISTS(SELECT 1 FROM public."task_checklists" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskComment' THEN EXISTS(SELECT 1 FROM public."task_comments" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskEvent' THEN EXISTS(SELECT 1 FROM public."task_events" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskFieldDefinition' THEN EXISTS(SELECT 1 FROM public."task_field_definitions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskLabel' THEN EXISTS(SELECT 1 FROM public."task_labels" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskSet' THEN EXISTS(SELECT 1 FROM public."task_sets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskSetAttempt' THEN EXISTS(SELECT 1 FROM public."task_set_attempts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskSetItem' THEN EXISTS(SELECT 1 FROM public."task_set_items" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskType' THEN EXISTS(SELECT 1 FROM public."task_types" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Thought' THEN EXISTS(SELECT 1 FROM public."thoughts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Thread' THEN EXISTS(SELECT 1 FROM public."threads" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ToolCall' THEN EXISTS(SELECT 1 FROM public."tool_calls" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ToolRegistryEntry' THEN EXISTS(SELECT 1 FROM public."tool_registry_entries" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active') OR (t.isolation_state='active' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=s->>'organizationId') AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')) AND true)
 WHEN 'VoiceSession' THEN EXISTS(SELECT 1 FROM public."voice_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowInstallation' THEN EXISTS(SELECT 1 FROM public."workflow_installations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowRun' THEN EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowStepRun' THEN EXISTS(SELECT 1 FROM public."workflow_step_runs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowTemplate' THEN EXISTS(SELECT 1 FROM public."workflow_templates" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 ELSE false END) FROM original
$privacy$;
CREATE OR REPLACE FUNCTION security.mcp_secret_visible(target_ref text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $secret$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_secret t CROSS JOIN original WHERE t.ref=target_ref
  AND t.isolation_state='active' AND t.credential_epoch IS NOT NULL AND EXISTS(SELECT 1 FROM security.mcp_credential_origins o WHERE o.ref=t.ref AND o.mint_id=t.credential_mint_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id AND o.owner_user_id=t.owner_user_id) AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND ((s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')
   OR (t.credential_audience='mcp_api_key' AND EXISTS(SELECT 1 FROM public.mcp_server_instances i
    JOIN public.mcp_catalog_entries c ON c.id=i.catalog_entry_id WHERE i.id=t.credential_placement_id
     AND i.credential_ref=t.ref AND i.scope_type NOT IN ('user','system') AND i.isolation_state='active'
     AND i.organization_id=t.organization_id AND i.team_id=t.team_id AND c.api_key_configuration_valid
     AND c.isolation_state='active' AND security.private_pa_mcp_server_instances_visible(i.id)))
   OR (t.credential_audience='mcp_team_client' AND EXISTS(SELECT 1 FROM public.mcp_oauth_clients c
    WHERE c.id=t.credential_placement_id AND c.client_secret_ref=t.ref AND c.data_kind='TEAM_CLIENT'
     AND c.isolation_state='active' AND c.registration_metadata_safe
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id))
   OR (t.credential_audience='hubspot' AND EXISTS(SELECT 1 FROM public.hubspot_sync_connections c
    WHERE c.id=t.credential_placement_id AND c.connection_ref=t.ref AND c.isolation_state='active'
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id)))),false)
$secret$;
CREATE OR REPLACE FUNCTION security.check_closed_catalogue(expected_class text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $catalogue$
BEGIN
  IF NOT security.check_serving_role(expected_class) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=c.relname
      AND r.object_kind=CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END
    WHERE n.nspname IN ('public','security') AND c.relkind IN ('r','p','S','v','m','f') AND c.relname<>'_prisma_migrations'
      AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.table_contract_digest(c.oid)
        OR r.structure_digest IS DISTINCT FROM security.table_structure_digest(c.oid)
        OR (c.relkind IN ('r','p') AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)))) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM security.protected_catalogue r LEFT JOIN pg_namespace n ON n.nspname=r.schema_name
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=r.object_name
    WHERE r.object_kind IN ('table','sequence') AND c.oid IS NULL) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=p.proname
      AND r.object_kind='function' AND r.signature=p.proargtypes::text
    WHERE n.nspname IN ('public','security') AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
      JOIN security.protected_catalogue x ON x.object_kind='extension' AND x.object_name=e.extname AND x.definition_digest=e.extversion
      WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
    AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.function_contract_digest(p.oid)
      OR r.privilege_digest IS DISTINCT FROM encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex'))) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_extension e LEFT JOIN security.protected_catalogue r ON r.object_kind='extension' AND r.object_name=e.extname
    WHERE e.extname<>'plpgsql' AND (r.object_name IS NULL OR r.definition_digest<>e.extversion)) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('nessie_data_owner','nessie_scope_verifier','nessie_runtime','nessie_auth_control',
    'nessie_policy_control','nessie_dispatch_control','nessie_descriptor_control','nessie_budget_predicate_owner','nessie_directory_asset_owner',
    'nessie_audit_integrity','nessie_auth_broker_owner','nessie_policy_broker_owner','nessie_dispatch_broker_owner',
    'nessie_descriptor_broker_owner','nessie_catalogue_guard','nessie_audit_anchor_owner','nessie_reference_guard_owner','nessie_mcp_execution_projection_owner')
    AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN RETURN false; END IF;
  IF has_table_privilege(session_user,'public._prisma_migrations','SELECT')
    OR has_table_privilege(session_user,'security.scope_signing_keys','SELECT') THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('public','security','pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' AND c.relkind IN ('r','p','v','m','f')
    AND has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('public','security','pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'
      AND has_function_privilege(session_user,p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
        JOIN security.protected_catalogue r ON r.object_kind='extension' AND r.object_name=e.extname
          AND r.definition_digest=e.extversion WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'))
    THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_mcp_execution_projection_owner' AND NOT rolinherit)
   OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles
    WHERE rolname='nessie_mcp_execution_projection_owner') OR member=(SELECT oid FROM pg_roles
    WHERE rolname='nessie_mcp_execution_projection_owner')) THEN RETURN false; END IF;
  RETURN true;
END $catalogue$;

ALTER FUNCTION security.mcp_original_use_source() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_original_use_source() FROM PUBLIC;
ALTER FUNCTION security.capture_mcp_credential_generation() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_mcp_credential_generation() FROM PUBLIC;
ALTER FUNCTION security.mcp_original_mint_visible(text,uuid,uuid,uuid,uuid,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_original_mint_visible(text,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
ALTER FUNCTION security.mcp_selected_original_credential(uuid,text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_selected_original_credential(uuid,text) FROM PUBLIC;
ALTER FUNCTION security.capture_original_mcp_credential_use(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_original_mcp_credential_use(jsonb) FROM PUBLIC;
ALTER FUNCTION security.original_mcp_use_receipt(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.original_mcp_use_receipt(uuid) FROM PUBLIC;
ALTER FUNCTION security.assert_original_mcp_credential_use(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.assert_original_mcp_credential_use(uuid) FROM PUBLIC;
ALTER FUNCTION security.mcp_captured_credential_visible(uuid,uuid,text,uuid,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_captured_credential_visible(uuid,uuid,text,uuid,uuid) FROM PUBLIC;
ALTER FUNCTION security.capture_mcp_recovery_original_use() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_mcp_recovery_original_use() FROM PUBLIC;
ALTER FUNCTION security.prepare_original_mcp_trigger_pause(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.prepare_original_mcp_trigger_pause(uuid) FROM PUBLIC;
ALTER FUNCTION security.capture_original_mcp_trigger_pause() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_original_mcp_trigger_pause() FROM PUBLIC;
ALTER FUNCTION security.pause_original_mcp_trigger(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.pause_original_mcp_trigger(uuid) FROM PUBLIC;
ALTER FUNCTION security.recheck_original_mcp_terminal_commit() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.recheck_original_mcp_terminal_commit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_original_mcp_credential_use(jsonb) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.assert_original_mcp_credential_use(uuid) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.mcp_captured_credential_visible(uuid,uuid,text,uuid,uuid) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.mcp_original_mint_visible(text,uuid,uuid,uuid,uuid,uuid) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.prepare_original_mcp_trigger_pause(uuid) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.pause_original_mcp_trigger(uuid) TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('mcp_original_use_source','capture_mcp_credential_generation','mcp_original_mint_visible','mcp_selected_original_credential','capture_original_mcp_credential_use','original_mcp_use_receipt','assert_original_mcp_credential_use','mcp_captured_credential_visible','capture_mcp_recovery_original_use','prepare_original_mcp_trigger_pause','capture_original_mcp_trigger_pause','pause_original_mcp_trigger','recheck_original_mcp_terminal_commit','mcp_original_execution_context','mcp_original_job_wall_clock','configured_source_terminal_commit_permitted');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('mcp_secret_visible','private_pa_lineage_visible','require_team_scope','verified_scope','source_authority_active','verified_team_frame','check_closed_catalogue','private_pa_runs_visible','private_pa_tasks_visible','private_pa_agents_visible','private_pa_threads_visible','private_pa_channels_visible','private_pa_projects_visible') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'public',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='assert_agent_todo_principal_scope';
SELECT security.record_table_contracts('public',ARRAY['agent_trigger_mcp_dependencies','mcp_credential_failures','mcp_oauth_secret','mcp_server_credential_overrides','agent_triggers','agent_app_connection_requests','agent_todo_templates','agent_todos','queue_jobs','runs','tasks','agents','threads','channels','projects','agent_bindings']);
SELECT security.record_table_contracts('security',ARRAY['mcp_credential_origins','mcp_credential_use_receipts','mcp_health_terminal_permits','source_authority_grants']);
