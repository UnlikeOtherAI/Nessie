-- Credentials capture their original issuer proof atomically. Historical
-- unproved bindings are never upgraded by guessing a current human selection.
ALTER TABLE security.credential_authority_bindings
 ADD COLUMN original_session_id uuid,
 ADD COLUMN original_scope_generation bigint CHECK(original_scope_generation>=0),
 ADD COLUMN original_project_id uuid,
 ADD COLUMN original_voice_installation_id uuid,
 ADD COLUMN credential_token_hash text CHECK(credential_token_hash~'^[0-9a-f]{64}$');
ALTER TABLE security.credential_authority_bindings ADD CONSTRAINT original_credential_source_pair
 CHECK((original_session_id IS NULL)=(original_scope_generation IS NULL));

CREATE FUNCTION security.capture_original_credential_binding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE scope jsonb; source jsonb; kind text; original_sid uuid; original_generation bigint; voice_installation_id uuid;
BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  scope := security.verified_scope();
  IF scope IS NULL OR scope->>'principalKind'<>'user' OR scope->>'authorityKind'<>'human_session'
    OR NEW.isolation_state<>'active' OR NEW.user_id::text<>scope->>'principalId'
    OR NEW.organization_id::text<>scope->>'organizationId' OR NEW.team_id::text<>scope->>'teamId'
    OR NEW.token_version::text<>scope->>'subjectVersion' OR NEW.token_hash !~ '^[0-9a-f]{64}$'
    OR NEW.expires_at<=clock_timestamp() OR NEW.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Original credential issuance refused' USING ERRCODE='42501'; END IF;
  source := security.session_source_metadata(scope);
  IF source IS NULL THEN RAISE EXCEPTION 'Original credential issuance refused' USING ERRCODE='42501'; END IF;
  original_sid := (scope->>'authorityRef')::uuid;
  original_generation := (scope->>'authorityFence')::bigint;
  IF TG_TABLE_NAME='agent_access_credentials' THEN kind := 'agent_credential';
  ELSIF TG_TABLE_NAME='voice_device_credentials' THEN
    kind := 'voice_credential'; voice_installation_id := NEW.installation_id;
    IF NEW.session_id IS DISTINCT FROM original_sid::text THEN
      RAISE EXCEPTION 'Original credential issuance refused' USING ERRCODE='42501'; END IF;
  ELSE RAISE EXCEPTION 'Original credential issuance refused' USING ERRCODE='42501'; END IF;
  INSERT INTO security.credential_authority_bindings(credential_kind,credential_id,credential_fence,
    principal_id,subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at,original_session_id,original_scope_generation,
    original_project_id,original_voice_installation_id,credential_token_hash)
  VALUES(kind,NEW.id,scope->>'subjectVersion',(scope->>'principalId')::uuid,(scope->>'subjectVersion')::bigint,
    (scope->>'organizationId')::uuid,(scope->>'teamId')::uuid,source->>'external_org_id',source->>'external_team_id',
    source->>'uoa_subject',(source->>'uoa_token_version')::bigint,source->>'provider_id',source->>'evidence_digest',
    LEAST(NEW.expires_at,(source->>'expires_at')::timestamptz),original_sid,original_generation,NEW.project_id,
    voice_installation_id,NEW.token_hash);
  RETURN NEW;
END $capture$;
ALTER FUNCTION security.capture_original_credential_binding() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.capture_original_credential_binding() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.verified_scope() TO nessie_auth_broker_owner;
CREATE TRIGGER isolation_080_original_credential_capture AFTER INSERT ON public.agent_access_credentials
 FOR EACH ROW EXECUTE FUNCTION security.capture_original_credential_binding();
CREATE TRIGGER isolation_080_original_credential_capture AFTER INSERT ON public.voice_device_credentials
 FOR EACH ROW EXECUTE FUNCTION security.capture_original_credential_binding();

-- This private verifier reads only authentication/identity metadata. Neither a
-- serving login nor a control login can call it or enumerate these rows.
GRANT SELECT(id,organization_id,team_id,user_id,project_id,token_hash,token_version,expires_at,revoked_at,
 isolation_state,scopes) ON public.agent_access_credentials TO nessie_scope_verifier;
GRANT SELECT(id,organization_id,team_id,user_id,project_id,token_hash,token_version,expires_at,revoked_at,
 isolation_state,session_id,installation_id) ON public.voice_device_credentials TO nessie_scope_verifier;

CREATE OR REPLACE FUNCTION security.credential_source_metadata(scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE binding security.credential_authority_bindings; live boolean; original_source jsonb;
BEGIN
  IF scope->>'authorityKind' NOT IN ('agent_credential','voice_credential') OR scope->>'principalKind'<>'user'
    THEN RETURN NULL; END IF;
  SELECT b.* INTO binding FROM security.credential_authority_bindings b JOIN public.users u ON u.id=b.principal_id
    JOIN public.teams t ON t.id=b.team_id AND t.organization_id=b.organization_id JOIN public.organizations o ON o.id=b.organization_id
    WHERE b.credential_kind=scope->>'authorityKind' AND b.credential_id=(scope->>'authorityRef')::uuid
    AND b.credential_fence=scope->>'authorityFence' AND b.principal_id::text=scope->>'principalId'
    AND b.subject_version::text=scope->>'subjectVersion' AND u.token_version=b.subject_version
    AND b.organization_id::text=scope->>'organizationId' AND b.team_id::text=scope->>'teamId'
    AND COALESCE(b.external_org_id,'')=COALESCE(scope->>'externalOrganizationId','')
    AND COALESCE(b.external_team_id,'')=COALESCE(scope->>'externalTeamId','') AND b.expires_at>clock_timestamp()
    AND b.original_session_id IS NOT NULL AND b.original_project_id IS NOT NULL
    AND b.credential_token_hash IS NOT NULL AND NOT t.system_managed
    AND ((b.uoa_subject IS NOT NULL AND u.uoa_sub=b.uoa_subject AND o.external_org_id=b.external_org_id
      AND t.external_org_id=b.external_org_id AND t.external_team_id=b.external_team_id)
      OR (b.uoa_subject IS NULL AND u.uoa_sub IS NULL AND o.external_org_id IS NULL
        AND t.external_org_id IS NULL AND t.external_team_id IS NULL AND security.local_identity_enabled()));
  IF binding.credential_id IS NULL THEN RETURN NULL; END IF;
  original_source := security.session_source_metadata(jsonb_build_object('authorityKind','human_session',
    'principalKind','user','authorityRef',binding.original_session_id,
    'authorityFence',binding.original_scope_generation::text,'principalId',binding.principal_id,
    'subjectVersion',binding.subject_version::text,'organizationId',binding.organization_id,'teamId',binding.team_id,
    'externalOrganizationId',binding.external_org_id,'externalTeamId',binding.external_team_id));
  IF original_source IS NULL OR original_source->>'uoa_subject' IS DISTINCT FROM binding.uoa_subject
    OR original_source->>'uoa_token_version' IS DISTINCT FROM binding.uoa_token_version::text
    OR original_source->>'provider_id' IS DISTINCT FROM binding.provider_id
    OR (original_source->>'expires_at')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
  IF binding.credential_kind='agent_credential' THEN
    SELECT EXISTS(SELECT 1 FROM public.agent_access_credentials c WHERE c.id=binding.credential_id
      AND c.organization_id=binding.organization_id AND c.team_id=binding.team_id AND c.user_id=binding.principal_id
      AND c.token_hash=binding.credential_token_hash AND c.token_version::text=binding.credential_fence
      AND c.token_version=binding.subject_version AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
      AND c.isolation_state='active' AND c.project_id=binding.original_project_id) INTO live;
  ELSE
    SELECT EXISTS(SELECT 1 FROM public.voice_device_credentials c JOIN public.voice_installations i ON i.id=c.installation_id
      JOIN public.auth_sessions s ON s.id=binding.original_session_id AND s.user_id=c.user_id
      WHERE c.id=binding.credential_id AND c.organization_id=binding.organization_id AND c.team_id=binding.team_id
      AND c.user_id=binding.principal_id AND c.token_hash=binding.credential_token_hash
      AND c.token_version::text=binding.credential_fence AND c.token_version=binding.subject_version
      AND c.session_id=binding.original_session_id::text AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
      AND c.isolation_state='active' AND i.organization_id=binding.organization_id AND i.user_id=binding.principal_id
      AND i.revoked_at IS NULL AND s.revoked_at IS NULL AND s.scope_generation=binding.original_scope_generation
      AND s.selected_organization_id=binding.organization_id AND s.selected_team_id=binding.team_id
      AND c.project_id=binding.original_project_id AND c.installation_id=binding.original_voice_installation_id
      AND c.session_id=binding.original_session_id::text) INTO live;
  END IF;
  IF NOT live THEN RETURN NULL; END IF;
  IF binding.expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
  RETURN to_jsonb(binding);
END $metadata$;

CREATE FUNCTION security.inspect_original_credential(kind text,token_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE binding security.credential_authority_bindings; source jsonb; control jsonb:=security.current_control();
 organization_role text; team_role text;
BEGIN
  SELECT b.* INTO binding FROM security.credential_authority_bindings b WHERE b.credential_kind=kind
    AND b.credential_token_hash=inspect_original_credential.token_hash AND b.expires_at>clock_timestamp();
  IF binding.credential_id IS NULL THEN RETURN NULL; END IF;
  source := security.credential_source_metadata(jsonb_build_object('authorityKind',kind,'principalKind','user',
    'authorityRef',binding.credential_id,'authorityFence',binding.credential_fence,'principalId',binding.principal_id,
    'subjectVersion',binding.subject_version::text,'organizationId',binding.organization_id,'teamId',binding.team_id,
    'externalOrganizationId',binding.external_org_id,'externalTeamId',binding.external_team_id));
  IF source IS NULL THEN RETURN NULL; END IF;
  IF binding.uoa_subject IS NULL THEN
    SELECT m.role::text INTO organization_role FROM public.organization_members m
      WHERE m.organization_id=binding.organization_id AND m.user_id=binding.principal_id AND m.deactivated_at IS NULL;
    SELECT m.role::text INTO team_role FROM public.team_members m
      WHERE m.team_id=binding.team_id AND m.user_id=binding.principal_id;
    IF organization_role IS NULL OR team_role IS NULL THEN RETURN NULL; END IF;
  END IF;
  IF (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
    OR security.credential_source_metadata(jsonb_build_object('authorityKind',kind,'principalKind','user',
      'authorityRef',binding.credential_id,'authorityFence',binding.credential_fence,'principalId',binding.principal_id,
      'subjectVersion',binding.subject_version::text,'organizationId',binding.organization_id,'teamId',binding.team_id,
      'externalOrganizationId',binding.external_org_id,'externalTeamId',binding.external_team_id)) IS NULL
    THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('organizationId',binding.organization_id,'teamId',binding.team_id,
    'principalKind','user','principalId',binding.principal_id,'subjectVersion',binding.subject_version::text,
    'authorityKind',kind,'authorityRef',binding.credential_id,'authorityFence',binding.credential_fence,
    'evidenceDigest',binding.credential_token_hash,'externalOrganizationId',binding.external_org_id,
    'externalTeamId',binding.external_team_id,'uoaSubject',binding.uoa_subject,'uoaTokenVersion',binding.uoa_token_version,
    'localOrganizationRole',organization_role,'localTeamRole',team_role,'sourceMode','interactive',
    'expiresAt',LEAST((control->>'expiresAt')::bigint,floor(extract(epoch FROM binding.expires_at)*1000)::bigint));
END $inspect$;
ALTER FUNCTION security.inspect_original_credential(text,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.inspect_original_credential(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.inspect_original_credential(text,text) TO nessie_auth_broker_owner;

CREATE POLICY local_credential_original_org_role ON public.organization_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND security.current_control()->>'operation'='auth_inspect_credential'
   AND EXISTS(SELECT 1 FROM security.credential_authority_bindings b WHERE b.organization_id=organization_members.organization_id
     AND b.principal_id=organization_members.user_id AND b.uoa_subject IS NULL
     AND b.credential_token_hash=security.current_control()->>'evidenceDigest'));
CREATE POLICY local_credential_original_team_role ON public.team_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND security.current_control()->>'operation'='auth_inspect_credential'
   AND EXISTS(SELECT 1 FROM security.credential_authority_bindings b WHERE b.team_id=team_members.team_id
     AND b.principal_id=team_members.user_id AND b.uoa_subject IS NULL
     AND b.credential_token_hash=security.current_control()->>'evidenceDigest'));

GRANT SELECT(id,organization_id,team_id,user_id,project_id,token_hash,token_version,expires_at,revoked_at,
 isolation_state,scopes) ON public.agent_access_credentials TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,user_id,project_id,token_hash,token_version,expires_at,revoked_at,
 isolation_state,session_id,installation_id) ON public.voice_device_credentials TO nessie_auth_broker_owner;
CREATE POLICY fixed_original_credential_projection ON public.agent_access_credentials FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_inspect_credential'
   AND id::text=security.current_control()->>'authorityRef' AND user_id::text=security.current_control()->>'principalId'
   AND organization_id::text=security.current_control()->>'organizationId' AND team_id::text=security.current_control()->>'teamId');
CREATE POLICY fixed_original_credential_projection ON public.voice_device_credentials FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_inspect_credential'
   AND id::text=security.current_control()->>'authorityRef' AND user_id::text=security.current_control()->>'principalId'
   AND organization_id::text=security.current_control()->>'organizationId' AND team_id::text=security.current_control()->>'teamId');

CREATE FUNCTION security.original_voice_provisioning_source_active() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $source$
DECLARE control jsonb:=security.current_control(); source jsonb;
BEGIN
 IF control->>'operation' IS DISTINCT FROM 'auth_inspect_credential'
  OR control->>'kind' IS DISTINCT FROM 'interactive_session'
  OR control->>'issuerId' IS DISTINCT FROM 'nessie.session.v1'
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN false; END IF;
 source:=security.session_source_metadata(jsonb_build_object('authorityKind','human_session','principalKind','user',
  'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion',
  'organizationId',control->>'organizationId','teamId',control->>'teamId',
  'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
  'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId'));
 RETURN source IS NOT NULL AND (source->>'expires_at')::timestamptz>clock_timestamp()
  AND source->>'uoa_subject' IS NOT DISTINCT FROM control->>'uoaSubject'
  AND source->>'uoa_token_version' IS NOT DISTINCT FROM control->>'uoaTokenVersion'
  AND EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
    JOIN public.users u ON u.id=(source->>'principal_id')::uuid
   WHERE t.id=(source->>'team_id')::uuid AND t.organization_id=(source->>'organization_id')::uuid
    AND NOT t.system_managed AND u.token_version::text=source->>'subject_version'
    AND u.uoa_sub IS NOT DISTINCT FROM source->>'uoa_subject'
    AND o.external_org_id IS NOT DISTINCT FROM source->>'external_org_id'
    AND t.external_org_id IS NOT DISTINCT FROM source->>'external_org_id'
    AND t.external_team_id IS NOT DISTINCT FROM source->>'external_team_id'
    AND (source->>'uoa_subject' IS NOT NULL OR security.local_identity_enabled()));
END $source$;
ALTER FUNCTION security.original_voice_provisioning_source_active() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_provisioning_source_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_provisioning_source_active() TO nessie_auth_broker_owner;

-- A provisioning session can resolve only the requested device identity for
-- its own original human/org. No device label, activity, sessions or list leaves it.
GRANT SELECT(id,organization_id,user_id,revoked_at) ON public.voice_installations TO nessie_auth_broker_owner;
CREATE POLICY original_voice_provisioning_device ON public.voice_installations FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_inspect_credential'
  AND organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId'
  AND security.original_voice_provisioning_source_active());

CREATE FUNCTION security.auth_inspect_credential(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $rpc$
DECLARE control jsonb:=security.require_control(input,'auth_inspect_credential','nessie_auth_control');
 proof jsonb:=input-'_controlAssertion'; kind text; binding jsonb; result jsonb;
BEGIN
  IF proof->>'purpose'='own_voice_provisioning_device' THEN
    IF proof-ARRAY['purpose','installationId']<>'{}'::jsonb
      OR jsonb_typeof(proof->'installationId') IS DISTINCT FROM 'string'
      OR proof->>'installationId' !~ '^[0-9a-f-]{36}$'
      OR control->>'kind' IS DISTINCT FROM 'interactive_session'
      OR NOT security.original_voice_provisioning_source_active() THEN
      RAISE EXCEPTION 'Original voice provisioning refused' USING ERRCODE='42501'; END IF;
    SELECT jsonb_build_object('id',i.id,'organizationId',i.organization_id,'userId',i.user_id) INTO result
      FROM public.voice_installations i WHERE i.id=(proof->>'installationId')::uuid
        AND i.organization_id::text=control->>'organizationId' AND i.user_id::text=control->>'principalId'
        AND i.revoked_at IS NULL;
    IF (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
      OR NOT security.original_voice_provisioning_source_active() THEN RETURN NULL; END IF;
    RETURN result;
  END IF;
  IF proof->>'purpose'='admit_presented' THEN
    kind := CASE control->>'issuerId' WHEN 'nessie.agent.bearer.v1' THEN 'agent_credential'
      WHEN 'nessie.voice.bearer.v1' THEN 'voice_credential' END;
    IF kind IS NULL OR control->>'kind'<>'credential_bearer'
      OR proof-ARRAY['purpose','tokenHash']<>'{}'::jsonb OR proof->>'tokenHash' !~ '^[0-9a-f]{64}$'
      OR proof->>'tokenHash' IS DISTINCT FROM control->>'evidenceDigest' THEN
      RAISE EXCEPTION 'Original credential admission refused' USING ERRCODE='42501'; END IF;
    RETURN security.inspect_original_credential(kind,proof->>'tokenHash');
  END IF;
  IF proof IS DISTINCT FROM '{"purpose":"own_credential"}'::jsonb OR control->>'kind'<>'credential_authority'
    OR control->>'issuerId' NOT IN ('agent_credential','voice_credential') THEN
    RAISE EXCEPTION 'Original credential admission refused' USING ERRCODE='42501'; END IF;
  kind := control->>'issuerId';
  binding := security.credential_source_metadata(jsonb_build_object('authorityKind',kind,'principalKind','user',
    'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence','principalId',control->>'principalId',
    'subjectVersion',control->>'subjectVersion','organizationId',control->>'organizationId','teamId',control->>'teamId',
    'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId'));
  IF binding IS NULL OR binding->>'credential_token_hash' IS DISTINCT FROM control->>'evidenceDigest'
    OR binding->>'uoa_subject' IS DISTINCT FROM control->>'uoaSubject'
    OR binding->>'uoa_token_version' IS DISTINCT FROM control->>'uoaTokenVersion' THEN RETURN NULL; END IF;
  IF kind='agent_credential' THEN
    SELECT jsonb_build_object('id',c.id,'organizationId',c.organization_id,'teamId',c.team_id,'userId',c.user_id,
      'projectId',c.project_id,'tokenVersion',c.token_version,'expiresAt',c.expires_at,'scopes',c.scopes)
      INTO result FROM public.agent_access_credentials c WHERE c.id=(control->>'authorityRef')::uuid;
  ELSE
    SELECT jsonb_build_object('id',c.id,'organizationId',c.organization_id,'teamId',c.team_id,'userId',c.user_id,
      'projectId',c.project_id,'tokenVersion',c.token_version,'expiresAt',c.expires_at,'sessionId',c.session_id,
      'installationId',c.installation_id,'selectionGeneration',binding->>'original_scope_generation')
      INTO result FROM public.voice_device_credentials c WHERE c.id=(control->>'authorityRef')::uuid;
  END IF;
  IF (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
    OR security.credential_source_metadata(jsonb_build_object('authorityKind',kind,'principalKind','user',
      'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
      'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion',
      'organizationId',control->>'organizationId','teamId',control->>'teamId',
      'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId')) IS NULL
    THEN RETURN NULL; END IF;
  RETURN result;
END $rpc$;
ALTER FUNCTION security.auth_inspect_credential(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_inspect_credential(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_inspect_credential(jsonb) TO nessie_auth_control;

UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND c.schema_name='security'
 AND c.object_kind='function' AND c.object_name IN ('credential_source_metadata','scope_authority_active','verified_scope',
  'valid_agent_access_credentials_references','valid_agent_access_credentials_parents',
  'valid_voice_device_credentials_references','valid_voice_device_credentials_parents')
 AND p.proname=c.object_name;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('capture_original_credential_binding','inspect_original_credential','auth_inspect_credential',
  'original_voice_provisioning_source_active');
SELECT security.record_table_contracts('security',ARRAY['credential_authority_bindings']);
SELECT security.record_table_contracts('public',ARRAY['agent_access_credentials','voice_device_credentials',
 'organization_members','team_members','voice_installations']);
