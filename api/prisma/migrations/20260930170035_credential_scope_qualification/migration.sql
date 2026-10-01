-- Keep the original source predicates, owner and ACL. The PL/pgSQL local
-- must not collide with the credential tables' team_id column.
CREATE OR REPLACE FUNCTION security.scope_authority_active(fields jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $authority$
DECLARE org_id uuid := (fields->>7)::uuid; scope_team_id uuid := (fields->>8)::uuid;
  principal text := fields->>10; expected_subject_version bigint := (fields->>11)::bigint;
  authority_ref uuid := (fields->>13)::uuid; current_fence text := fields->>14;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
    WHERE t.id=scope_team_id AND t.organization_id=org_id AND NOT t.system_managed
    AND COALESCE(o.external_org_id,'')=fields->>15 AND COALESCE(t.external_org_id,'')=fields->>15
    AND COALESCE(t.external_team_id,'')=fields->>16) THEN RETURN false; END IF;
  IF fields->>12='human_session' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
      WHERE s.id=authority_ref AND s.user_id::text=principal AND s.revoked_at IS NULL
      AND s.selected_organization_id=org_id AND s.selected_team_id=scope_team_id AND s.scope_generation::text=current_fence
      AND u.token_version=expected_subject_version);
  ELSIF fields->>12='agent_credential' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.agent_access_credentials c JOIN public.users u ON u.id=c.user_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=scope_team_id AND c.user_id::text=principal
      AND c.token_version::text=current_fence AND c.token_version=expected_subject_version AND u.token_version=expected_subject_version
      AND c.expires_at>statement_timestamp() AND c.revoked_at IS NULL AND c.isolation_state='active');
  ELSIF fields->>12='voice_credential' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.voice_device_credentials c
      JOIN public.users u ON u.id=c.user_id JOIN public.voice_installations i ON i.id=c.installation_id
      JOIN public.auth_sessions s ON s.id::text=c.session_id AND s.user_id=c.user_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=scope_team_id AND c.user_id::text=principal
      AND i.organization_id=org_id AND i.user_id=c.user_id AND i.revoked_at IS NULL AND s.revoked_at IS NULL
      AND c.token_version::text=current_fence AND c.token_version=expected_subject_version AND u.token_version=expected_subject_version
      AND c.expires_at>statement_timestamp() AND c.revoked_at IS NULL AND c.isolation_state='active');
  ELSIF fields->>12='sweep_claim' THEN
    IF to_regprocedure('security.sweep_authority_active(jsonb)') IS NULL
      OR to_regprocedure('security.sweep_scope_metadata(jsonb)') IS NULL THEN RETURN false; END IF;
    RETURN security.sweep_authority_active(fields);
  ELSIF fields->>12='job_claim' THEN
    IF to_regprocedure('security.job_authority_active(jsonb)') IS NULL THEN RETURN false; END IF;
    RETURN security.job_authority_active(fields);
  END IF;
  RETURN false;
END $authority$;
DO $contract$
DECLARE changed integer;
BEGIN
 UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(p.oid)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='scope_authority_active' AND c.schema_name='security'
  AND c.object_name=p.proname AND c.object_kind='function' AND c.signature=p.proargtypes::text;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Original credential verifier contract is missing' USING ERRCODE='42501'; END IF;
END $contract$;
