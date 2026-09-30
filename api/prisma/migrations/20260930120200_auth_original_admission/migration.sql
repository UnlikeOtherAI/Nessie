-- Fixed admission reads return authority metadata only, never content or hosted identity mirrors.
GRANT SELECT(organization_id,user_id,role,deactivated_at) ON public.organization_members TO nessie_scope_verifier;
GRANT SELECT(team_id,user_id,role) ON public.team_members TO nessie_scope_verifier;
CREATE POLICY local_auth_role ON public.organization_members FOR SELECT TO nessie_scope_verifier
  USING(security.local_identity_enabled() AND organization_id::text=security.current_control()->>'organizationId'
    AND user_id::text=security.current_control()->>'principalId');
CREATE POLICY local_auth_role ON public.team_members FOR SELECT TO nessie_scope_verifier
  USING(security.local_identity_enabled() AND team_id::text=security.current_control()->>'teamId'
    AND user_id::text=security.current_control()->>'principalId');

CREATE FUNCTION security.local_current_roles() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $roles$
DECLARE control jsonb := security.current_control(); organization_role text; team_role text;
BEGIN
  IF NOT security.local_identity_enabled() OR control IS NULL OR control->>'uoaSubject' IS NOT NULL
    OR control->>'externalOrganizationId' IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=(control->>'principalId')::uuid AND u.uoa_sub IS NULL) THEN RETURN NULL; END IF;
  SELECT m.role::text INTO organization_role FROM public.organization_members m
    WHERE m.organization_id=(control->>'organizationId')::uuid AND m.user_id=(control->>'principalId')::uuid
    AND m.deactivated_at IS NULL;
  SELECT m.role::text INTO team_role FROM public.team_members m
    WHERE m.team_id=(control->>'teamId')::uuid AND m.user_id=(control->>'principalId')::uuid;
  IF organization_role IS NULL OR team_role IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('organizationRole',organization_role,'teamRole',team_role);
END $roles$;
ALTER FUNCTION security.local_current_roles() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.local_current_roles() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_current_roles() TO nessie_auth_broker_owner;

CREATE FUNCTION security.inspect_current_session() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE control jsonb := security.current_control(); binding security.session_authority_bindings; roles jsonb;
BEGIN
  IF control IS NULL OR control->>'kind' NOT IN ('session_probe','interactive_session')
    OR control->>'issuerId'<>'nessie.session.v1' OR control->>'authorityFence' !~ '^\d+$' THEN RETURN NULL; END IF;
  SELECT b.* INTO binding FROM security.session_authority_bindings b
    JOIN public.auth_sessions s ON s.id=b.session_id JOIN public.users u ON u.id=b.principal_id
    JOIN public.teams t ON t.id=b.team_id AND t.organization_id=b.organization_id
    JOIN public.organizations o ON o.id=t.organization_id
    WHERE b.session_id=(control->>'authorityRef')::uuid AND b.scope_generation::text=control->>'authorityFence'
    AND b.principal_id::text=control->>'principalId' AND b.subject_version::text=control->>'subjectVersion'
    AND b.organization_id::text=control->>'organizationId' AND b.team_id::text=control->>'teamId'
    AND s.user_id=b.principal_id AND s.revoked_at IS NULL AND s.scope_generation=b.scope_generation
    AND s.selected_organization_id=b.organization_id AND s.selected_team_id=b.team_id AND u.token_version=b.subject_version
    AND NOT t.system_managed AND b.expires_at>statement_timestamp()
    AND COALESCE(b.external_org_id,'')=COALESCE(control->>'externalOrganizationId','')
    AND COALESCE(b.external_team_id,'')=COALESCE(control->>'externalTeamId','')
    AND COALESCE(b.uoa_subject,'')=COALESCE(control->>'uoaSubject','')
    AND COALESCE(b.uoa_token_version::text,'')=COALESCE(control->>'uoaTokenVersion','')
    AND ((b.uoa_subject IS NOT NULL AND u.uoa_sub=b.uoa_subject AND o.external_org_id=b.external_org_id
      AND t.external_org_id=b.external_org_id AND t.external_team_id=b.external_team_id)
      OR (b.uoa_subject IS NULL AND u.uoa_sub IS NULL AND o.external_org_id IS NULL
        AND t.external_org_id IS NULL AND t.external_team_id IS NULL AND security.local_identity_enabled()));
  IF binding.session_id IS NULL THEN RETURN NULL; END IF;
  IF binding.uoa_subject IS NULL THEN
    roles := security.local_current_roles();
    IF roles IS NULL THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object('organizationId',binding.organization_id,'teamId',binding.team_id,
    'principalKind','user','principalId',binding.principal_id,'subjectVersion',binding.subject_version::text,
    'authorityKind','human_session','authorityRef',binding.session_id,'authorityFence',binding.scope_generation::text,
    'evidenceDigest',control->>'evidenceDigest','externalOrganizationId',binding.external_org_id,
    'externalTeamId',binding.external_team_id,'uoaSubject',binding.uoa_subject,'uoaTokenVersion',binding.uoa_token_version,
    'localOrganizationRole',roles->>'organizationRole','localTeamRole',roles->>'teamRole','sourceMode','interactive',
    'expiresAt',LEAST((control->>'expiresAt')::bigint,floor(extract(epoch FROM binding.expires_at)*1000)::bigint));
END $inspect$;
ALTER FUNCTION security.inspect_current_session() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.inspect_current_session() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.inspect_current_session() TO nessie_auth_broker_owner;

CREATE FUNCTION security.auth_inspect_session(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE control jsonb := security.require_control(input,'auth_inspect_session','nessie_auth_control');
BEGIN
  IF input-'_controlAssertion'-'sessionId'<>'{}'::jsonb OR jsonb_typeof(input->'sessionId') IS DISTINCT FROM 'string'
    OR input->>'sessionId' IS DISTINCT FROM control->>'authorityRef' THEN
    RAISE EXCEPTION 'Original session authority refused' USING ERRCODE='42501'; END IF;
  RETURN security.inspect_current_session();
END $inspect$;
ALTER FUNCTION security.auth_inspect_session(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_inspect_session(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_inspect_session(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_resolve_job_authority(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $resolve$
DECLARE control jsonb := security.require_control(input,'auth_resolve_job_authority','nessie_auth_control'); proof jsonb;
BEGIN
  proof := input-'_controlAssertion';
  IF control->>'kind'<>'credential_bearer' OR control->>'issuerId'<>'dispatch'
    OR proof-ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']<>'{}'::jsonb
    OR (SELECT count(*) FROM jsonb_object_keys(proof))<>6
    OR EXISTS(SELECT 1 FROM jsonb_each(proof) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'string')
    OR proof->>'kind' NOT IN ('job','sweep')
    OR proof->>'receiptId' !~ '^[0-9a-f-]{36}$' OR proof->>'workerBootId' !~ '^[0-9a-f-]{36}$'
    OR proof->>'fence' !~ '^[0-9a-f]{64}$' OR proof->>'nonce' !~ '^[0-9a-f]{64}$'
    OR proof->>'workerBootToken' !~ '^[0-9a-f]{64}$'
    OR control->>'evidenceDigest'<>encode(public.digest(proof->>'nonce','sha256'),'hex') THEN
    RAISE EXCEPTION 'Original claim authority refused' USING ERRCODE='42501'; END IF;
  IF to_regprocedure('security.resolve_claim_authority(jsonb)') IS NULL THEN RETURN NULL; END IF;
  RETURN security.resolve_claim_authority(proof);
END $resolve$;
ALTER FUNCTION security.auth_resolve_job_authority(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_resolve_job_authority(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_resolve_job_authority(jsonb) TO nessie_auth_control;

GRANT UPDATE(revoked_at) ON public.auth_sessions TO nessie_auth_broker_owner;
CREATE POLICY fixed_auth_revoke ON public.auth_sessions FOR UPDATE TO nessie_auth_broker_owner
  USING(user_id::text=security.current_control()->>'principalId'
    AND security.current_control()->>'operation'='auth_revoke_own_session')
  WITH CHECK(user_id::text=security.current_control()->>'principalId'
    AND security.current_control()->>'operation'='auth_revoke_own_session');
CREATE FUNCTION security.auth_revoke_own_session(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $revoke$
DECLARE control jsonb := security.require_control(input,'auth_revoke_own_session','nessie_auth_control'); changed integer;
BEGIN
  IF input-'_controlAssertion'-'sessionId'<>'{}'::jsonb OR jsonb_typeof(input->'sessionId') IS DISTINCT FROM 'string'
    OR input->>'sessionId' !~ '^[0-9a-f-]{36}$'
    OR security.inspect_current_session() IS NULL
    OR (control->>'kind'='session_probe' AND input->>'sessionId'<>control->>'authorityRef') THEN
    RAISE EXCEPTION 'Session revocation refused' USING ERRCODE='42501'; END IF;
  UPDATE public.auth_sessions SET revoked_at=COALESCE(revoked_at,statement_timestamp())
    WHERE id=(input->>'sessionId')::uuid AND user_id=(control->>'principalId')::uuid;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN jsonb_build_object('revoked',changed=1);
END $revoke$;
ALTER FUNCTION security.auth_revoke_own_session(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_revoke_own_session(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_revoke_own_session(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('local_current_roles','inspect_current_session','auth_inspect_session',
    'auth_resolve_job_authority','auth_revoke_own_session');
SELECT security.record_table_contracts('public',ARRAY['organization_members','team_members','auth_sessions']);
