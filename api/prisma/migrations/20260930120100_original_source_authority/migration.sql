-- Original authority is product auth state, never a mutable account-link selection.
CREATE TABLE security.session_authority_bindings (
  session_id uuid NOT NULL REFERENCES public.auth_sessions(id) ON DELETE CASCADE,
  scope_generation bigint NOT NULL CHECK(scope_generation>=0), principal_id uuid NOT NULL REFERENCES public.users(id),
  subject_version bigint NOT NULL, organization_id uuid NOT NULL, team_id uuid NOT NULL,
  external_org_id text, external_team_id text, uoa_subject text, uoa_token_version bigint,
  provider_id text NOT NULL, evidence_digest text NOT NULL CHECK(evidence_digest~'^[0-9a-f]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  PRIMARY KEY(session_id,scope_generation),
  FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id),
  CHECK((external_org_id IS NULL AND external_team_id IS NULL AND uoa_subject IS NULL AND uoa_token_version IS NULL)
    OR (external_org_id IS NOT NULL AND external_team_id IS NOT NULL AND uoa_subject IS NOT NULL AND uoa_token_version IS NOT NULL))
);
CREATE TABLE security.source_authority_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, team_id uuid NOT NULL,
  mode text NOT NULL CHECK(mode IN ('interactive','configured','mechanical')),
  principal_kind text NOT NULL CHECK(principal_kind IN ('user','service')), principal_id text NOT NULL,
  subject_version bigint NOT NULL, authorizer_user_id uuid REFERENCES public.users(id),
  source_kind text NOT NULL CHECK(source_kind IN ('human_session','agent_credential','voice_credential','mechanical_target',
    'agent_trigger','workflow_installation','outcome_job','task_set','agent_todo','agent_reminder','ticket_work',
    'gmail_action','dashboard_source','board_source','comms_connection','comms_endpoint','comms_meta_page',
    'product_integration_run','product_team_enablement','ticket_policy','mailbox_send_action')),
  source_ref uuid NOT NULL, source_generation bigint,
  issuing_authority_kind text NOT NULL CHECK(issuing_authority_kind IN
    ('human_session','agent_credential','voice_credential','mechanical_target')),
  issuing_authority_ref uuid NOT NULL, issuing_authority_fence text NOT NULL,
  grant_fence text NOT NULL DEFAULT encode(public.gen_random_bytes(32),'hex') CHECK(grant_fence~'^[0-9a-f]{64}$'),
  external_org_id text, external_team_id text, uoa_subject text, uoa_token_version bigint,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, revoked_at timestamptz,
  FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id),
  CHECK((external_org_id IS NULL)=(external_team_id IS NULL)),
  CHECK((uoa_subject IS NULL)=(uoa_token_version IS NULL)),
  CHECK((mode='mechanical' AND principal_kind='service' AND authorizer_user_id IS NULL
    AND uoa_subject IS NULL AND expires_at IS NOT NULL AND source_kind='mechanical_target')
    OR (mode<>'mechanical' AND principal_kind='user' AND principal_id=authorizer_user_id::text
      AND ((external_org_id IS NULL AND uoa_subject IS NULL) OR (external_org_id IS NOT NULL AND uoa_subject IS NOT NULL)))),
  CHECK(mode='configured' OR expires_at IS NOT NULL), CHECK(mode<>'configured' OR source_generation IS NOT NULL)
);
CREATE TABLE security.credential_authority_bindings (
  credential_kind text NOT NULL CHECK(credential_kind IN ('agent_credential','voice_credential')),
  credential_id uuid NOT NULL, credential_fence text NOT NULL CHECK(credential_fence~'^\d+$'),
  principal_id uuid NOT NULL REFERENCES public.users(id), subject_version bigint NOT NULL,
  organization_id uuid NOT NULL, team_id uuid NOT NULL, external_org_id text, external_team_id text,
  uoa_subject text, uoa_token_version bigint, provider_id text NOT NULL,
  evidence_digest text NOT NULL CHECK(evidence_digest~'^[0-9a-f]{64}$'), expires_at timestamptz NOT NULL,
  PRIMARY KEY(credential_kind,credential_id,credential_fence),
  FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id),
  CHECK((external_org_id IS NULL AND external_team_id IS NULL AND uoa_subject IS NULL AND uoa_token_version IS NULL)
    OR (external_org_id IS NOT NULL AND external_team_id IS NOT NULL AND uoa_subject IS NOT NULL AND uoa_token_version IS NOT NULL))
);
CREATE INDEX source_authority_exact_source ON security.source_authority_grants
  (organization_id,team_id,source_kind,source_ref,source_generation) WHERE revoked_at IS NULL;

DO $metadata$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['session_authority_bindings','source_authority_grants','credential_authority_bindings'] LOOP
    EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
    EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
    EXECUTE format('GRANT SELECT ON security.%I TO nessie_scope_verifier,nessie_auth_broker_owner,nessie_dispatch_broker_owner',table_name);
    EXECUTE format('GRANT INSERT ON security.%I TO nessie_auth_broker_owner',table_name);
    EXECUTE format('CREATE POLICY private_fixed_metadata ON security.%I TO nessie_scope_verifier,nessie_auth_broker_owner,nessie_dispatch_broker_owner USING(true)',table_name);
    EXECUTE format('CREATE POLICY private_fixed_capture ON security.%I FOR INSERT TO nessie_auth_broker_owner WITH CHECK(true)',table_name);
    INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
      VALUES('security',table_name,'table','I');
  END LOOP;
END $metadata$;
GRANT UPDATE(revoked_at) ON security.source_authority_grants TO nessie_auth_broker_owner;
CREATE POLICY private_fixed_revoke ON security.source_authority_grants FOR UPDATE TO nessie_auth_broker_owner
  USING(true) WITH CHECK(true);

-- Only immutable canonical identity/session/credential metadata. No profile or content grants.
GRANT SELECT(id,token_version,uoa_sub) ON public.users TO nessie_auth_broker_owner;
GRANT SELECT(id,selected_organization_id,selected_team_id,user_id,scope_generation,revoked_at) ON public.auth_sessions
  TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,external_org_id,external_team_id,system_managed) ON public.teams TO nessie_auth_broker_owner;
GRANT SELECT(id,external_org_id) ON public.organizations TO nessie_auth_broker_owner;
CREATE POLICY fixed_auth_subject ON public.users FOR SELECT TO nessie_auth_broker_owner
  USING(id::text=security.current_control()->>'principalId');
CREATE POLICY fixed_auth_session ON public.auth_sessions FOR SELECT TO nessie_auth_broker_owner
  USING(user_id::text=security.current_control()->>'principalId');
CREATE POLICY fixed_auth_team ON public.teams FOR SELECT TO nessie_auth_broker_owner
  USING(id::text=security.current_control()->>'teamId' AND organization_id::text=security.current_control()->>'organizationId');
CREATE POLICY fixed_auth_organization ON public.organizations FOR SELECT TO nessie_auth_broker_owner
  USING(id::text=security.current_control()->>'organizationId');

CREATE FUNCTION security.session_source_metadata(scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE binding security.session_authority_bindings;
BEGIN
  IF scope->>'authorityKind'<>'human_session' OR scope->>'principalKind'<>'user' THEN RETURN NULL; END IF;
  SELECT b.* INTO binding FROM security.session_authority_bindings b
    JOIN public.auth_sessions s ON s.id=b.session_id JOIN public.users u ON u.id=b.principal_id
    WHERE b.session_id=(scope->>'authorityRef')::uuid AND b.scope_generation::text=scope->>'authorityFence'
    AND b.principal_id::text=scope->>'principalId' AND b.subject_version::text=scope->>'subjectVersion'
    AND s.user_id=b.principal_id AND s.revoked_at IS NULL AND s.scope_generation=b.scope_generation
    AND s.selected_organization_id=b.organization_id AND s.selected_team_id=b.team_id AND u.token_version=b.subject_version
    AND b.organization_id::text=scope->>'organizationId' AND b.team_id::text=scope->>'teamId'
    AND COALESCE(b.external_org_id,'')=COALESCE(scope->>'externalOrganizationId','')
    AND COALESCE(b.external_team_id,'')=COALESCE(scope->>'externalTeamId','') AND b.expires_at>statement_timestamp();
  IF binding.session_id IS NULL THEN RETURN NULL; END IF;
  RETURN to_jsonb(binding);
END $metadata$;
ALTER FUNCTION security.session_source_metadata(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.session_source_metadata(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.session_source_metadata(jsonb) TO nessie_auth_broker_owner;

CREATE FUNCTION security.credential_source_metadata(scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE binding security.credential_authority_bindings; live boolean;
BEGIN
  IF scope->>'authorityKind' NOT IN ('agent_credential','voice_credential') OR scope->>'principalKind'<>'user' THEN RETURN NULL; END IF;
  SELECT b.* INTO binding FROM security.credential_authority_bindings b JOIN public.users u ON u.id=b.principal_id
    WHERE b.credential_kind=scope->>'authorityKind' AND b.credential_id=(scope->>'authorityRef')::uuid
    AND b.credential_fence=scope->>'authorityFence' AND b.principal_id::text=scope->>'principalId'
    AND b.subject_version::text=scope->>'subjectVersion' AND u.token_version=b.subject_version
    AND (u.uoa_sub=b.uoa_subject OR u.uoa_sub IS NULL AND b.uoa_subject IS NULL)
    AND b.organization_id::text=scope->>'organizationId' AND b.team_id::text=scope->>'teamId'
    AND COALESCE(b.external_org_id,'')=COALESCE(scope->>'externalOrganizationId','')
    AND COALESCE(b.external_team_id,'')=COALESCE(scope->>'externalTeamId','') AND b.expires_at>statement_timestamp();
  IF binding.credential_id IS NULL THEN RETURN NULL; END IF;
  IF binding.credential_kind='agent_credential' THEN
    SELECT EXISTS(SELECT 1 FROM public.agent_access_credentials c WHERE c.id=binding.credential_id
      AND c.organization_id=binding.organization_id AND c.team_id=binding.team_id AND c.user_id=binding.principal_id
      AND c.token_version::text=binding.credential_fence AND c.token_version=binding.subject_version
      AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp() AND c.isolation_state='active') INTO live;
  ELSE
    SELECT EXISTS(SELECT 1 FROM public.voice_device_credentials c JOIN public.voice_installations i ON i.id=c.installation_id
      JOIN public.auth_sessions s ON s.id::text=c.session_id AND s.user_id=c.user_id
      WHERE c.id=binding.credential_id AND c.organization_id=binding.organization_id AND c.team_id=binding.team_id
      AND c.user_id=binding.principal_id AND c.token_version::text=binding.credential_fence
      AND c.token_version=binding.subject_version AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
      AND c.isolation_state='active' AND i.revoked_at IS NULL AND s.revoked_at IS NULL) INTO live;
  END IF;
  IF NOT live THEN RETURN NULL; END IF;
  RETURN to_jsonb(binding);
END $metadata$;
ALTER FUNCTION security.credential_source_metadata(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.credential_source_metadata(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.credential_source_metadata(jsonb) TO nessie_auth_broker_owner;

CREATE FUNCTION security.source_authority_active(grant_id uuid,grant_fence text,organization_id uuid,team_id uuid,
  principal_kind text,principal_id text,subject_version text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
DECLARE grant_row security.source_authority_grants; source jsonb;
BEGIN
  SELECT g.* INTO grant_row FROM security.source_authority_grants g
    WHERE g.id=grant_id AND g.grant_fence=source_authority_active.grant_fence
    AND g.organization_id=source_authority_active.organization_id AND g.team_id=source_authority_active.team_id
    AND g.principal_kind=source_authority_active.principal_kind AND g.principal_id=source_authority_active.principal_id
    AND g.subject_version::text=source_authority_active.subject_version AND g.revoked_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp());
  IF grant_row.id IS NULL THEN RETURN false; END IF;
  IF grant_row.mode='mechanical' THEN
    RETURN EXISTS(SELECT 1 FROM security.worker_boot_receipts b WHERE b.id=grant_row.issuing_authority_ref
      AND b.generation::text=grant_row.issuing_authority_fence AND b.revoked_at IS NULL
      AND b.expires_at>statement_timestamp());
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=grant_row.authorizer_user_id
    AND u.id::text=grant_row.principal_id AND u.token_version=grant_row.subject_version
    AND (grant_row.uoa_subject IS NULL AND u.uoa_sub IS NULL OR u.uoa_sub=grant_row.uoa_subject)) THEN RETURN false; END IF;
  IF grant_row.issuing_authority_kind='human_session' THEN
    IF NOT EXISTS(SELECT 1 FROM public.auth_sessions s WHERE s.id=grant_row.issuing_authority_ref
      AND s.user_id=grant_row.authorizer_user_id AND s.revoked_at IS NULL
      AND (grant_row.mode='configured' OR (s.selected_organization_id=grant_row.organization_id
        AND s.selected_team_id=grant_row.team_id AND s.scope_generation::text=grant_row.issuing_authority_fence))) THEN RETURN false; END IF;
  ELSIF grant_row.issuing_authority_kind='agent_credential' THEN
    IF NOT EXISTS(SELECT 1 FROM public.agent_access_credentials c WHERE c.id=grant_row.issuing_authority_ref
      AND c.organization_id=grant_row.organization_id AND c.team_id=grant_row.team_id
      AND c.user_id=grant_row.authorizer_user_id AND c.token_version::text=grant_row.issuing_authority_fence
      AND c.token_version=grant_row.subject_version AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
      AND c.isolation_state='active') THEN RETURN false; END IF;
  ELSIF grant_row.issuing_authority_kind='voice_credential' THEN
    IF NOT EXISTS(SELECT 1 FROM public.voice_device_credentials c JOIN public.voice_installations i ON i.id=c.installation_id
      JOIN public.auth_sessions s ON s.id::text=c.session_id AND s.user_id=c.user_id
      WHERE c.id=grant_row.issuing_authority_ref AND c.organization_id=grant_row.organization_id AND c.team_id=grant_row.team_id
      AND c.user_id=grant_row.authorizer_user_id AND c.token_version::text=grant_row.issuing_authority_fence
      AND c.token_version=grant_row.subject_version AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
      AND c.isolation_state='active' AND i.revoked_at IS NULL AND s.revoked_at IS NULL) THEN RETURN false; END IF;
  ELSE RETURN false; END IF;
  IF grant_row.mode='configured' THEN
    IF to_regprocedure('security.configured_source_metadata(text,uuid)') IS NULL THEN RETURN false; END IF;
    source := security.configured_source_metadata(grant_row.source_kind,grant_row.source_ref);
    IF source IS NULL OR source->>'organizationId' IS DISTINCT FROM grant_row.organization_id::text
      OR source->>'teamId' IS DISTINCT FROM grant_row.team_id::text
      OR source->>'sourceAuthorityRef' IS DISTINCT FROM grant_row.id::text
      OR source->>'sourceAuthorityFence' IS DISTINCT FROM grant_row.grant_fence THEN RETURN false; END IF;
    IF source->>'generation'=grant_row.source_generation::text AND COALESCE((source->>'active')::boolean,false)
      THEN RETURN true; END IF;
    IF to_regprocedure('security.configured_source_terminal_commit_permitted(uuid,text,jsonb)') IS NULL THEN RETURN false; END IF;
    RETURN security.configured_source_terminal_commit_permitted(grant_row.id,grant_row.grant_fence,source);
  END IF;
  RETURN true;
END $active$;
ALTER FUNCTION security.source_authority_active(uuid,text,uuid,uuid,text,text,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.source_authority_active(uuid,text,uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.source_authority_active(uuid,text,uuid,uuid,text,text,text)
  TO nessie_auth_broker_owner,nessie_dispatch_broker_owner;

-- Local memberships are an installed local identity authority. These are
-- metadata-only verifier grants, never a serving/control LOGIN projection.
GRANT SELECT(organization_id,user_id,role,deactivated_at) ON public.organization_members TO nessie_scope_verifier;
GRANT SELECT(team_id,user_id,role) ON public.team_members TO nessie_scope_verifier;
CREATE POLICY local_source_role ON public.organization_members FOR SELECT TO nessie_scope_verifier
  USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.source_authority_grants g
    WHERE g.organization_id=organization_members.organization_id AND g.authorizer_user_id=organization_members.user_id
    AND g.uoa_subject IS NULL AND g.revoked_at IS NULL));
CREATE POLICY local_source_role ON public.team_members FOR SELECT TO nessie_scope_verifier
  USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.source_authority_grants g
    WHERE g.team_id=team_members.team_id AND g.authorizer_user_id=team_members.user_id
    AND g.uoa_subject IS NULL AND g.revoked_at IS NULL));
CREATE FUNCTION security.source_authority_record(grant_id uuid,grant_fence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $record$
DECLARE grant_row security.source_authority_grants; organization_role text; team_role text;
BEGIN
  SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=grant_id
    AND g.grant_fence=source_authority_record.grant_fence;
  IF grant_row.id IS NULL OR NOT security.source_authority_active(grant_row.id,grant_row.grant_fence,
    grant_row.organization_id,grant_row.team_id,grant_row.principal_kind,grant_row.principal_id,
    grant_row.subject_version::text) THEN RETURN NULL; END IF;
  IF grant_row.uoa_subject IS NULL AND grant_row.mode<>'mechanical' THEN
    IF NOT security.local_identity_enabled() THEN RETURN NULL; END IF;
    SELECT m.role::text INTO organization_role FROM public.organization_members m
      WHERE m.organization_id=grant_row.organization_id AND m.user_id=grant_row.authorizer_user_id AND m.deactivated_at IS NULL;
    SELECT m.role::text INTO team_role FROM public.team_members m
      WHERE m.team_id=grant_row.team_id AND m.user_id=grant_row.authorizer_user_id;
    IF organization_role IS NULL OR team_role IS NULL THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object('organizationId',grant_row.organization_id,'teamId',grant_row.team_id,
    'principalKind',grant_row.principal_kind,'principalId',grant_row.principal_id,
    'subjectVersion',grant_row.subject_version::text,'sourceMode',grant_row.mode,
    'sourceKind',grant_row.source_kind,'sourceRef',grant_row.source_ref,'sourceGeneration',grant_row.source_generation,
    'sourceAuthorityRef',grant_row.id,'sourceAuthorityFence',grant_row.grant_fence,
    'authorizerUserId',grant_row.authorizer_user_id,'issuingAuthorityKind',grant_row.issuing_authority_kind,
    'issuingAuthorityRef',grant_row.issuing_authority_ref,'issuingAuthorityFence',grant_row.issuing_authority_fence,
    'externalOrganizationId',grant_row.external_org_id,'externalTeamId',grant_row.external_team_id,
    'uoaSubject',grant_row.uoa_subject,'uoaTokenVersion',grant_row.uoa_token_version,
    'localOrganizationRole',organization_role,'localTeamRole',team_role,
    'expiresAt',CASE WHEN grant_row.expires_at IS NULL THEN NULL
      ELSE floor(extract(epoch FROM grant_row.expires_at)*1000)::bigint END);
END $record$;
ALTER FUNCTION security.source_authority_record(uuid,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.source_authority_record(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.source_authority_record(uuid,text) TO nessie_dispatch_broker_owner;

CREATE FUNCTION security.capture_queue_source_authority() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE scope jsonb := security.require_team_scope(); binding jsonb; grant_row security.source_authority_grants;
BEGIN
  IF scope->>'authorityKind' IN ('job_claim','sweep_claim') THEN
    SELECT g.* INTO grant_row FROM security.source_authority_grants g
      WHERE g.id=(scope->>'sourceAuthorityRef')::uuid AND g.grant_fence=scope->>'sourceAuthorityFence';
    IF grant_row.id IS NULL OR NOT security.source_authority_active(grant_row.id,grant_row.grant_fence,
      (scope->>'organizationId')::uuid,(scope->>'teamId')::uuid,scope->>'principalKind',scope->>'principalId',
      scope->>'subjectVersion') THEN RAISE EXCEPTION 'Original source authority refused' USING ERRCODE='42501'; END IF;
  ELSIF scope->>'authorityKind'='human_session' THEN
    binding := security.session_source_metadata(scope);
    IF binding IS NULL THEN RAISE EXCEPTION 'Original session binding refused' USING ERRCODE='42501'; END IF;
    INSERT INTO security.source_authority_grants(organization_id,team_id,mode,principal_kind,principal_id,subject_version,
      authorizer_user_id,source_kind,source_ref,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
      external_org_id,external_team_id,uoa_subject,uoa_token_version,expires_at)
    VALUES((scope->>'organizationId')::uuid,(scope->>'teamId')::uuid,'interactive','user',scope->>'principalId',
      (scope->>'subjectVersion')::bigint,(scope->>'principalId')::uuid,'human_session',(scope->>'authorityRef')::uuid,
      'human_session',(scope->>'authorityRef')::uuid,scope->>'authorityFence',binding->>'external_org_id',
      binding->>'external_team_id',binding->>'uoa_subject',(binding->>'uoa_token_version')::bigint,
      (binding->>'expires_at')::timestamptz) RETURNING * INTO grant_row;
  ELSIF scope->>'authorityKind' IN ('agent_credential','voice_credential') THEN
    binding := security.credential_source_metadata(scope);
    IF binding IS NULL THEN RAISE EXCEPTION 'Original credential binding refused' USING ERRCODE='42501'; END IF;
    INSERT INTO security.source_authority_grants(organization_id,team_id,mode,principal_kind,principal_id,subject_version,
      authorizer_user_id,source_kind,source_ref,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
      external_org_id,external_team_id,uoa_subject,uoa_token_version,expires_at)
    VALUES((scope->>'organizationId')::uuid,(scope->>'teamId')::uuid,'interactive','user',scope->>'principalId',
      (scope->>'subjectVersion')::bigint,(scope->>'principalId')::uuid,scope->>'authorityKind',(scope->>'authorityRef')::uuid,
      scope->>'authorityKind',(scope->>'authorityRef')::uuid,scope->>'authorityFence',binding->>'external_org_id',
      binding->>'external_team_id',binding->>'uoa_subject',(binding->>'uoa_token_version')::bigint,
      (binding->>'expires_at')::timestamptz) RETURNING * INTO grant_row;
  ELSE
    RAISE EXCEPTION 'Original credential binding refused' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('id',grant_row.id,'kind',grant_row.source_kind,'fence',grant_row.grant_fence,
    'authorizerUserId',grant_row.authorizer_user_id);
END $capture$;
ALTER FUNCTION security.capture_queue_source_authority() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.capture_queue_source_authority() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_queue_source_authority() TO nessie_runtime;

CREATE FUNCTION security.mechanical_target_binding(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $binding$
DECLARE control jsonb := security.current_control(); result jsonb;
BEGIN
  IF control IS NULL OR control->>'kind'<>'worker_boot' OR control->>'operation'<>'dispatch_claim_sweep_page'
    OR jsonb_typeof(input) IS DISTINCT FROM 'object'
    OR input-ARRAY['mode','kind','targetId','revision','organizationId','teamId','principalId',
      'workerBootId','workerBootGeneration','leaseUntil']<>'{}'::jsonb
    OR (SELECT count(*) FROM jsonb_object_keys(input))<>10
    OR EXISTS(SELECT 1 FROM jsonb_each(input) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'string')
    OR input->>'mode'<>'mechanical' OR input->>'principalId'<>control->>'principalId'
    OR input->>'workerBootId'<>control->>'authorityRef' OR input->>'workerBootGeneration'<>control->>'authorityFence'
    OR to_regprocedure('security.mechanical_source_capture_permitted(jsonb)') IS NULL
    OR NOT security.mechanical_source_capture_permitted(input) THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('externalOrganizationId',o.external_org_id,'externalTeamId',t.external_team_id) INTO result
    FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
    WHERE t.id=(input->>'teamId')::uuid AND t.organization_id=(input->>'organizationId')::uuid AND NOT t.system_managed
    AND ((o.external_org_id IS NULL AND t.external_team_id IS NULL) OR (o.external_org_id IS NOT NULL
      AND t.external_team_id IS NOT NULL AND t.external_org_id=o.external_org_id));
  RETURN result;
END $binding$;
ALTER FUNCTION security.mechanical_target_binding(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.mechanical_target_binding(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mechanical_target_binding(jsonb) TO nessie_auth_broker_owner;

-- This is internal fixed metadata input produced by a compiled root sweep
-- selector. It is not callable by serving roles and never admits a TeamScope.
CREATE FUNCTION security.capture_mechanical_source_authority(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $mechanical$
DECLARE control jsonb := security.current_control(); grant_row security.source_authority_grants;
  binding jsonb;
BEGIN
  IF control IS NULL OR control->>'kind'<>'worker_boot' OR control->>'operation'<>'dispatch_claim_sweep_page'
    OR jsonb_typeof(input) IS DISTINCT FROM 'object'
    OR input-ARRAY['mode','kind','targetId','revision','organizationId','teamId','principalId',
      'workerBootId','workerBootGeneration','leaseUntil']<>'{}'::jsonb
    OR (SELECT count(*) FROM jsonb_object_keys(input))<>10
    OR EXISTS(SELECT 1 FROM jsonb_each(input) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'string')
    OR NOT pg_has_role(session_user,'nessie_dispatch_control','MEMBER')
    OR input->>'principalId'<>control->>'principalId' OR input->>'workerBootId'<>control->>'authorityRef'
    OR input->>'workerBootGeneration'<>control->>'authorityFence' OR input->>'mode'<>'mechanical'
    OR input->>'kind' IS NULL OR input->>'targetId' IS NULL OR input->>'revision' IS NULL
    OR (input->>'leaseUntil')::timestamptz<=statement_timestamp()
    OR (input->>'leaseUntil')::timestamptz>statement_timestamp()+interval '15 minutes' THEN
    RAISE EXCEPTION 'Mechanical source capture refused' USING ERRCODE='42501'; END IF;
  IF to_regprocedure('security.mechanical_source_capture_permitted(jsonb)') IS NULL
    OR NOT security.mechanical_source_capture_permitted(input) THEN
    RAISE EXCEPTION 'Mechanical target provenance refused' USING ERRCODE='42501'; END IF;
  binding := security.mechanical_target_binding(input);
  IF binding IS NULL THEN RAISE EXCEPTION 'Mechanical target owner refused' USING ERRCODE='42501'; END IF;
  INSERT INTO security.source_authority_grants(organization_id,team_id,mode,principal_kind,principal_id,subject_version,
    source_kind,source_ref,source_generation,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
    external_org_id,external_team_id,expires_at)
  VALUES((input->>'organizationId')::uuid,(input->>'teamId')::uuid,'mechanical','service',control->>'principalId',0,
    'mechanical_target',(input->>'targetId')::uuid,NULL,'mechanical_target',(control->>'authorityRef')::uuid,
    control->>'authorityFence',binding->>'externalOrganizationId',binding->>'externalTeamId',
    (input->>'leaseUntil')::timestamptz) RETURNING * INTO grant_row;
  RETURN jsonb_build_object('id',grant_row.id,'kind',grant_row.source_kind,'fence',grant_row.grant_fence,'authorizerUserId',NULL);
END $mechanical$;
ALTER FUNCTION security.capture_mechanical_source_authority(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.capture_mechanical_source_authority(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mechanical_source_authority(jsonb) TO nessie_dispatch_broker_owner;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('session_source_metadata','credential_source_metadata','source_authority_active','source_authority_record',
    'capture_queue_source_authority','mechanical_target_binding','capture_mechanical_source_authority');
SELECT security.record_table_contracts('security',ARRAY['session_authority_bindings','source_authority_grants',
  'credential_authority_bindings']);
SELECT security.record_table_contracts('public',ARRAY['users','auth_sessions','teams','organizations',
  'organization_members','team_members']);
