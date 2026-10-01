-- The browser grant retains its actual original executable and human issuer.
-- No public model, profile copy, ciphertext grant or latest-job lookup is added.
CREATE TABLE security.browser_grant_origins (
 grant_id uuid PRIMARY KEY, organization_id uuid NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL,
 run_id uuid NOT NULL, task_id uuid NOT NULL, agent_id uuid NOT NULL, thread_id uuid NOT NULL,
 channel_id uuid NOT NULL, project_id uuid NOT NULL, ancestry_digest text NOT NULL CHECK(ancestry_digest~'^[0-9a-f]{64}$'),
 executor_digest text NOT NULL CHECK(executor_digest~'^[0-9a-f]{64}$'),
 claim_id uuid NOT NULL, claim_fence text NOT NULL, source_authority_ref uuid NOT NULL,
 source_authority_fence text NOT NULL CHECK(source_authority_fence~'^[0-9a-f]{64}$'),
 session_id uuid NOT NULL, scope_generation bigint NOT NULL, subject_version bigint NOT NULL,
 external_org_id text, external_team_id text, uoa_subject text, uoa_token_version bigint,
 binding_digest text NOT NULL CHECK(binding_digest~'^[0-9a-f]{64}$'), original_expires_at timestamptz NOT NULL,
 capture_backend integer NOT NULL, capture_xid xid8 NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE security.browser_teardown_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), fence text NOT NULL DEFAULT encode(public.gen_random_bytes(32),'hex'),
 grant_id uuid NOT NULL REFERENCES security.browser_grant_origins(grant_id),
 receipt_id uuid NOT NULL UNIQUE REFERENCES security.sweep_claim_receipts(id), receipt_fence text NOT NULL,
 receipt_nonce_digest text NOT NULL, target_revision text NOT NULL, worker_boot_id uuid NOT NULL,
 worker_boot_generation bigint NOT NULL, organization_id uuid NOT NULL, team_id uuid NOT NULL,
 card_id uuid NOT NULL, run_id uuid NOT NULL, agent_id uuid NOT NULL, thread_id uuid NOT NULL,
 browser_session_id uuid NOT NULL, connection_id uuid NOT NULL, provider_session_id text NOT NULL,
 provider_project_id text, credential_ref text NOT NULL, credential_mint_id uuid NOT NULL,
 credential_epoch uuid NOT NULL, original_session_run_id uuid,
 phase text NOT NULL DEFAULT 'prepared' CHECK(phase IN ('prepared','reduced','completed')),
 confirmed_until timestamptz, reduced_at timestamptz, completed_at timestamptz,
 effect_backend integer, effect_xid xid8, expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK(fence~'^[0-9a-f]{64}$')
);
DO $private$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['browser_grant_origins','browser_teardown_intents'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT ON security.%I TO nessie_reference_guard_owner,nessie_scope_verifier,
   nessie_dispatch_broker_owner,nessie_auth_broker_owner',table_name);
  EXECUTE format('CREATE POLICY fixed_browser_metadata ON security.%I FOR SELECT
   TO nessie_reference_guard_owner,nessie_scope_verifier,nessie_dispatch_broker_owner,nessie_auth_broker_owner USING(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',table_name,'table','PRIVATE_AUTHORITY');
 END LOOP;
END $private$;
GRANT INSERT ON security.browser_grant_origins TO nessie_reference_guard_owner;
CREATE POLICY captured_browser_origin ON security.browser_grant_origins FOR INSERT
 TO nessie_reference_guard_owner WITH CHECK(true);
GRANT INSERT,UPDATE(phase,confirmed_until,reduced_at,completed_at,effect_backend,effect_xid)
 ON security.browser_teardown_intents TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_browser_intent ON security.browser_teardown_intents TO nessie_dispatch_broker_owner
 USING(true) WITH CHECK(true);
GRANT SELECT(external_org_id,external_team_id) ON security.source_authority_grants TO nessie_reference_guard_owner;
GRANT UPDATE(id) ON public.auth_sessions,public.users TO nessie_scope_verifier;
GRANT UPDATE(id) ON security.source_authority_grants TO nessie_scope_verifier;
GRANT UPDATE(session_id) ON security.session_authority_bindings TO nessie_scope_verifier;
CREATE POLICY original_browser_session_lock ON public.auth_sessions FOR UPDATE TO nessie_scope_verifier
 USING(EXISTS(SELECT 1 FROM security.browser_grant_origins o WHERE o.session_id=auth_sessions.id)) WITH CHECK(false);
CREATE POLICY original_browser_subject_lock ON public.users FOR UPDATE TO nessie_scope_verifier
 USING(EXISTS(SELECT 1 FROM security.browser_grant_origins o WHERE o.user_id=users.id)) WITH CHECK(false);
CREATE POLICY original_browser_issuer_lock ON security.source_authority_grants FOR UPDATE TO nessie_scope_verifier
 USING(EXISTS(SELECT 1 FROM security.browser_grant_origins o WHERE o.source_authority_ref=source_authority_grants.id))
 WITH CHECK(false);

-- Only native ownership, privacy and entitlement metadata enter this digest.
-- All content remains behind ordinary original-human RLS.
GRANT SELECT(owner_user_id,visibility,agent_kind,parent_agent_id,deleted_at) ON public.agents TO nessie_reference_guard_owner;
GRANT SELECT(agent_id,channel_id) ON public.threads TO nessie_reference_guard_owner;
GRANT SELECT(run_id,agent_id,project_id,owner_user_id) ON public.tasks TO nessie_reference_guard_owner;
GRANT SELECT(type,visibility,dm_key,system_channel_type,project_id,deleted_at,archived_at)
 ON public.channels TO nessie_reference_guard_owner;
GRANT SELECT(deleted_at) ON public.projects TO nessie_reference_guard_owner;
GRANT SELECT(principal_user_id) ON public.agent_bindings TO nessie_reference_guard_owner;
DO $locks$
DECLARE target text;
BEGIN
 FOREACH target IN ARRAY ARRAY['agents','threads','tasks','channels','projects','agent_bindings','channel_members'] LOOP
  EXECUTE format('GRANT UPDATE(id) ON public.%I TO nessie_reference_guard_owner',target);
  EXECUTE format('CREATE POLICY original_browser_parent_lock ON public.%I FOR UPDATE TO nessie_reference_guard_owner
   USING(isolation_state=''active'') WITH CHECK(false)',target);
 END LOOP;
END $locks$;
CREATE FUNCTION security.browser_original_parent_digest(origin security.browser_grant_origins) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $parents$
DECLARE chain_ids uuid[]; chain jsonb; terminal uuid; pins record; presence jsonb; binding jsonb;
BEGIN
 WITH RECURSIVE ancestry AS (
  SELECT a.id,a.parent_agent_id,a.owner_user_id,a.visibility,a.agent_kind,ARRAY[a.id] AS seen,1 AS depth
   FROM public.agents a WHERE a.id=origin.agent_id AND a.organization_id=origin.organization_id
    AND a.team_id=origin.team_id AND a.isolation_state='active' AND a.deleted_at IS NULL
    AND ((a.visibility<>'private' AND a.agent_kind<>'personal_assistant') OR a.owner_user_id=origin.user_id)
  UNION ALL SELECT a.id,a.parent_agent_id,a.owner_user_id,a.visibility,a.agent_kind,x.seen||a.id,x.depth+1
   FROM ancestry x JOIN public.agents a ON a.id=x.parent_agent_id WHERE x.depth<16 AND NOT a.id=ANY(x.seen)
    AND a.organization_id=origin.organization_id AND a.team_id=origin.team_id AND a.isolation_state='active'
    AND a.deleted_at IS NULL AND ((a.visibility<>'private' AND a.agent_kind<>'personal_assistant') OR a.owner_user_id=origin.user_id))
 SELECT array_agg(id ORDER BY depth),jsonb_agg(jsonb_build_array(id,parent_agent_id,owner_user_id,visibility,agent_kind) ORDER BY depth),
  (array_agg(parent_agent_id ORDER BY depth DESC))[1] INTO chain_ids,chain,terminal FROM ancestry;
 IF chain_ids IS NULL OR terminal IS NOT NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.agents WHERE id=ANY(chain_ids) ORDER BY id FOR SHARE;
 SELECT h.id AS thread_id,h.agent_id AS thread_agent,c.id AS channel_id,c.type,c.visibility,c.dm_key,c.system_channel_type,
  j.id AS project_id,t.id AS task_id,t.project_id AS task_project,t.owner_user_id AS task_owner INTO pins
 FROM public.threads h JOIN public.channels c ON c.id=h.channel_id JOIN public.projects j ON j.id=c.project_id
  JOIN public.tasks t ON t.id=origin.task_id AND t.run_id=origin.run_id AND t.agent_id=origin.agent_id
 WHERE h.id=origin.thread_id AND c.id=origin.channel_id AND j.id=origin.project_id
  AND (t.project_id IS NULL OR t.project_id=j.id) AND c.deleted_at IS NULL AND c.archived_at IS NULL AND j.deleted_at IS NULL
  AND h.organization_id=origin.organization_id AND h.team_id=origin.team_id AND h.isolation_state='active'
  AND c.organization_id=origin.organization_id AND c.team_id=origin.team_id AND c.isolation_state='active'
  AND j.organization_id=origin.organization_id AND j.team_id=origin.team_id AND j.isolation_state='active'
  AND t.organization_id=origin.organization_id AND t.team_id=origin.team_id AND t.isolation_state='active'
 FOR SHARE OF h,c,j,t;
 IF pins.thread_id IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.agent_bindings WHERE channel_id=origin.channel_id AND agent_id=ANY(chain_ids) ORDER BY id FOR SHARE;
 SELECT jsonb_agg(jsonb_build_array(id,agent_id,principal_user_id) ORDER BY id) INTO binding
  FROM public.agent_bindings WHERE channel_id=origin.channel_id AND agent_id=ANY(chain_ids)
   AND organization_id=origin.organization_id AND team_id=origin.team_id AND isolation_state='active'
   AND (principal_user_id IS NULL OR principal_user_id=origin.user_id);
 IF binding IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.channel_members WHERE channel_id=origin.channel_id ORDER BY id FOR SHARE;
 SELECT jsonb_agg(jsonb_build_array(id,user_id) ORDER BY id) INTO presence FROM public.channel_members
  WHERE channel_id=origin.channel_id AND organization_id=origin.organization_id AND team_id=origin.team_id AND isolation_state='active';
 IF pins.type='dm' AND (jsonb_array_length(COALESCE(presence,'[]'))<>1 OR presence->0->>1<>origin.user_id::text) THEN RETURN NULL; END IF;
 RETURN encode(public.digest(jsonb_build_array(chain,to_jsonb(pins),binding,presence)::text,'sha256'),'hex');
END $parents$;
ALTER FUNCTION security.browser_original_parent_digest(security.browser_grant_origins) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.browser_original_parent_digest(security.browser_grant_origins) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.browser_original_parent_digest(security.browser_grant_origins)
 TO nessie_dispatch_broker_owner,nessie_auth_broker_owner;

CREATE FUNCTION security.browser_original_human_record(origin security.browser_grant_origins,locks boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $human$
DECLARE b security.session_authority_bindings; g security.source_authority_grants; expiry timestamptz;
 org_role text; team_role text;
BEGIN
 IF origin.grant_id IS NULL THEN RETURN NULL; END IF;
 IF locks THEN
  PERFORM 1 FROM public.users WHERE id=origin.user_id FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.auth_sessions WHERE id=origin.session_id FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM security.source_authority_grants WHERE id=origin.source_authority_ref FOR SHARE;
  PERFORM 1 FROM security.session_authority_bindings WHERE session_id=origin.session_id
   AND scope_generation=origin.scope_generation FOR SHARE;
 END IF;
 SELECT * INTO g FROM security.source_authority_grants WHERE id=origin.source_authority_ref
  AND grant_fence=origin.source_authority_fence AND organization_id=origin.organization_id AND team_id=origin.team_id
  AND principal_kind='user' AND principal_id=origin.user_id::text AND authorizer_user_id=origin.user_id
  AND subject_version=origin.subject_version AND issuing_authority_kind='human_session'
  AND issuing_authority_ref=origin.session_id AND issuing_authority_fence=origin.scope_generation::text
  AND external_org_id IS NOT DISTINCT FROM origin.external_org_id AND external_team_id IS NOT DISTINCT FROM origin.external_team_id
  AND uoa_subject IS NOT DISTINCT FROM origin.uoa_subject AND uoa_token_version IS NOT DISTINCT FROM origin.uoa_token_version
  AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
 IF g.id IS NULL OR NOT security.source_authority_active(g.id,g.grant_fence,origin.organization_id,origin.team_id,
  'user',origin.user_id::text,origin.subject_version::text) THEN RETURN NULL; END IF;
 SELECT a.* INTO b FROM security.session_authority_bindings a JOIN public.auth_sessions s ON s.id=a.session_id
  JOIN public.users u ON u.id=a.principal_id JOIN public.teams t ON t.id=a.team_id AND t.organization_id=a.organization_id
  JOIN public.organizations j ON j.id=a.organization_id
  WHERE a.session_id=origin.session_id AND a.scope_generation=origin.scope_generation
   AND a.principal_id=origin.user_id AND a.subject_version=origin.subject_version
   AND a.organization_id=origin.organization_id AND a.team_id=origin.team_id
   AND a.evidence_digest=origin.binding_digest AND a.external_org_id IS NOT DISTINCT FROM origin.external_org_id
   AND a.external_team_id IS NOT DISTINCT FROM origin.external_team_id AND a.uoa_subject IS NOT DISTINCT FROM origin.uoa_subject
   AND a.uoa_token_version IS NOT DISTINCT FROM origin.uoa_token_version AND a.expires_at>clock_timestamp()
   AND s.user_id=a.principal_id AND s.revoked_at IS NULL AND s.scope_generation=a.scope_generation
   AND s.selected_organization_id=a.organization_id AND s.selected_team_id=a.team_id
   AND u.token_version=a.subject_version AND u.uoa_sub IS NOT DISTINCT FROM a.uoa_subject
   AND j.external_org_id IS NOT DISTINCT FROM a.external_org_id AND t.external_org_id IS NOT DISTINCT FROM a.external_org_id
   AND t.external_team_id IS NOT DISTINCT FROM a.external_team_id AND NOT t.system_managed;
 IF b.session_id IS NULL THEN RETURN NULL; END IF;
 IF b.uoa_subject IS NULL THEN
  IF NOT security.local_identity_enabled() THEN RETURN NULL; END IF;
  SELECT role::text INTO org_role FROM public.organization_members WHERE organization_id=origin.organization_id
   AND user_id=origin.user_id AND deactivated_at IS NULL;
  SELECT role::text INTO team_role FROM public.team_members WHERE team_id=origin.team_id AND user_id=origin.user_id;
  IF org_role IS NULL OR team_role IS NULL THEN RETURN NULL; END IF;
 END IF;
 expiry:=LEAST(b.expires_at,origin.original_expires_at,COALESCE(g.expires_at,'infinity'::timestamptz));
 IF expiry<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('organizationId',b.organization_id,'teamId',b.team_id,'principalKind','user',
  'principalId',b.principal_id,'subjectVersion',b.subject_version::text,'authorityKind','human_session',
  'authorityRef',b.session_id,'authorityFence',b.scope_generation::text,'evidenceDigest',b.evidence_digest,
  'externalOrganizationId',b.external_org_id,'externalTeamId',b.external_team_id,'uoaSubject',b.uoa_subject,
  'uoaTokenVersion',b.uoa_token_version,'localOrganizationRole',org_role,'localTeamRole',team_role,
  'sourceMode','interactive','expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $human$;
ALTER FUNCTION security.browser_original_human_record(security.browser_grant_origins,boolean) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.browser_original_human_record(security.browser_grant_origins,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.browser_original_human_record(security.browser_grant_origins,boolean)
 TO nessie_reference_guard_owner,nessie_dispatch_broker_owner,nessie_auth_broker_owner;

CREATE FUNCTION security.capture_original_browser_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb; executable jsonb; g record; b security.session_authority_bindings; origin security.browser_grant_origins;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original browser executable required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  NEW.organization_id||':'||NEW.team_id,2300));
 executable:=security.mcp_original_execution_context();
 IF NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR NEW.user_id::text IS DISTINCT FROM s->>'principalId' OR NEW.run_id::text IS DISTINCT FROM executable->>'runId'
  OR NEW.agent_id::text IS DISTINCT FROM executable->>'agentId' OR NEW.thread_id::text IS DISTINCT FROM executable->>'threadId'
  OR NEW.status::text<>'pending' OR NEW.session_id IS NOT NULL OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original browser grant source mismatch' USING ERRCODE='42501'; END IF;
 SELECT issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,uoa_subject,uoa_token_version,
  external_org_id,external_team_id INTO g FROM security.source_authority_grants
  WHERE id=(s->>'sourceAuthorityRef')::uuid AND grant_fence=s->>'sourceAuthorityFence'
   AND organization_id=NEW.organization_id AND team_id=NEW.team_id AND authorizer_user_id=NEW.user_id;
 IF g.issuing_authority_kind IS DISTINCT FROM 'human_session' THEN
  RAISE EXCEPTION 'Original browser human issuer required' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM security.session_authority_bindings WHERE session_id=g.issuing_authority_ref
  AND scope_generation::text=g.issuing_authority_fence AND principal_id=NEW.user_id
  AND organization_id=NEW.organization_id AND team_id=NEW.team_id AND subject_version::text=s->>'subjectVersion';
 IF b.session_id IS NULL OR b.uoa_subject IS DISTINCT FROM g.uoa_subject
  OR b.uoa_token_version IS DISTINCT FROM g.uoa_token_version OR b.external_org_id IS DISTINCT FROM g.external_org_id
  OR b.external_team_id IS DISTINCT FROM g.external_team_id THEN
  RAISE EXCEPTION 'Original browser issuer binding refused' USING ERRCODE='42501'; END IF;
 origin.organization_id:=NEW.organization_id; origin.team_id:=NEW.team_id; origin.user_id:=NEW.user_id;
 origin.agent_id:=NEW.agent_id; origin.run_id:=NEW.run_id; origin.task_id:=(executable->>'taskId')::uuid;
 origin.thread_id:=NEW.thread_id; origin.channel_id:=(executable->>'channelId')::uuid; origin.project_id:=(executable->>'projectId')::uuid;
 origin.ancestry_digest:=security.browser_original_parent_digest(origin);
 IF origin.ancestry_digest IS NULL THEN RAISE EXCEPTION 'Original browser parent metadata refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.browser_grant_origins(grant_id,organization_id,team_id,user_id,run_id,task_id,agent_id,thread_id,
  channel_id,project_id,ancestry_digest,executor_digest,claim_id,claim_fence,source_authority_ref,source_authority_fence,session_id,
  scope_generation,subject_version,external_org_id,external_team_id,uoa_subject,uoa_token_version,binding_digest,
  original_expires_at,capture_backend,capture_xid)
 VALUES(NEW.id,NEW.organization_id,NEW.team_id,NEW.user_id,NEW.run_id,(executable->>'taskId')::uuid,NEW.agent_id,NEW.thread_id,
  (executable->>'channelId')::uuid,(executable->>'projectId')::uuid,origin.ancestry_digest,executable->>'executorDigest',
  (s->>'authorityRef')::uuid,s->>'authorityFence',(s->>'sourceAuthorityRef')::uuid,s->>'sourceAuthorityFence',
  b.session_id,b.scope_generation,b.subject_version,b.external_org_id,b.external_team_id,b.uoa_subject,b.uoa_token_version,
  b.evidence_digest,b.expires_at,pg_backend_pid(),pg_current_xact_id()) RETURNING * INTO origin;
 IF security.browser_original_human_record(origin) IS NULL THEN
  RAISE EXCEPTION 'Original browser human source retired' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $capture$;
ALTER FUNCTION security.capture_original_browser_grant() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_original_browser_grant() FROM PUBLIC;
CREATE TRIGGER isolation_030_original_browser_grant BEFORE INSERT ON public.browser_personal_access_grants
 FOR EACH ROW EXECUTE FUNCTION security.capture_original_browser_grant();
GRANT SELECT ON security.session_authority_bindings TO nessie_reference_guard_owner;
CREATE POLICY captured_browser_binding ON security.session_authority_bindings FOR SELECT TO nessie_reference_guard_owner USING(true);

CREATE FUNCTION security.recheck_original_browser_grant_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE s jsonb:=security.require_team_scope(); original jsonb;
BEGIN
 IF NEW.capture_backend<>pg_backend_pid() OR NEW.capture_xid<>pg_current_xact_id()
  OR s->>'authorityKind'<>'job_claim' OR s->>'authorityRef' IS DISTINCT FROM NEW.claim_id::text
  OR s->>'authorityFence' IS DISTINCT FROM NEW.claim_fence
  OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR security.browser_original_human_record(NEW) IS NULL THEN
  RAISE EXCEPTION 'Original browser capture expired before commit' USING ERRCODE='42501'; END IF;
 original:=security.mcp_original_execution_context();
 IF original->>'runId' IS DISTINCT FROM NEW.run_id::text OR original->>'executorDigest' IS DISTINCT FROM NEW.executor_digest THEN
  RAISE EXCEPTION 'Original browser executable changed before commit' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_original_browser_grant_commit() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.recheck_original_browser_grant_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_browser_grant_commit AFTER INSERT ON security.browser_grant_origins
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_browser_grant_commit();

-- The actual viewer producer opens a no-context personal session. Its NULL
-- run is admitted only through this permanent original grant, never as a
-- generic relaxed parent relation or a historical source reconstruction.
GRANT SELECT(requested_by_user_id,agent_browser_id,interaction_transport,connection_id)
 ON public.cloud_browser_sessions TO nessie_reference_guard_owner;
GRANT SELECT(scope,user_id) ON public.cloud_browser_connections TO nessie_reference_guard_owner;
CREATE OR REPLACE FUNCTION security.valid_browser_personal_access_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p."agent_id"::text=r->>'agent_id' AND p."thread_id"::text=r->>'thread_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p."agent_id"::text=r->>'agent_id' AND p."thread_id"::text=r->>'thread_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'run_id' IS NOT NULL)
  OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."cloud_browser_sessions" p WHERE p."id"::text=r->>'session_id'
   AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id')
  OR EXISTS(SELECT 1 FROM security.browser_grant_origins o JOIN public.cloud_browser_sessions s ON s.id::text=r->>'session_id'
   JOIN public.cloud_browser_connections b ON b.id=s.connection_id WHERE o.grant_id::text=r->>'id'
    AND o.run_id::text=r->>'run_id' AND o.agent_id::text=r->>'agent_id' AND o.thread_id::text=r->>'thread_id'
    AND o.organization_id::text=r->>'organization_id' AND o.team_id::text=r->>'team_id'
    AND EXISTS(SELECT 1 FROM public.browser_personal_access_grants n WHERE n.id=o.grant_id AND n.user_id=o.user_id
     AND n.organization_id=o.organization_id AND n.team_id=o.team_id AND n.isolation_state='active'
     AND n.run_id=o.run_id AND n.agent_id=o.agent_id AND n.thread_id=o.thread_id AND n.session_id=s.id)
    AND s.run_id IS NULL AND s.agent_browser_id IS NULL AND s.interaction_transport='mediated'
    AND s.requested_by_user_id=o.user_id AND s.agent_id=o.agent_id AND s.thread_id=o.thread_id
    AND s.organization_id=o.organization_id AND s.team_id=o.team_id AND s.isolation_state='active'
    AND b.organization_id=o.organization_id AND b.team_id=o.team_id AND b.isolation_state='active'
    AND b.scope='user' AND b.user_id=o.user_id))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."cloud_browser_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."cloud_browser_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('browser_original_human_record','browser_original_parent_digest','capture_original_browser_grant','recheck_original_browser_grant_commit');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('valid_browser_personal_access_grants_parents') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['browser_grant_origins','browser_teardown_intents','source_authority_grants','session_authority_bindings']);
SELECT security.record_table_contracts('public',ARRAY['auth_sessions','users','browser_personal_access_grants','agents','threads','tasks','channels','projects','agent_bindings','channel_members','cloud_browser_sessions','cloud_browser_connections']);
