-- Cryptographic frames stay private; scoped authority and compiled effects remain separate mandatory checks.
CREATE OR REPLACE FUNCTION security.scope_authority_active(fields jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $authority$
DECLARE org_id uuid := (fields->>7)::uuid; team_id uuid := (fields->>8)::uuid;
  principal text := fields->>10; expected_subject_version bigint := (fields->>11)::bigint;
  authority_ref uuid := (fields->>13)::uuid; current_fence text := fields->>14;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
    WHERE t.id=team_id AND t.organization_id=org_id AND NOT t.system_managed
    AND COALESCE(o.external_org_id,'')=fields->>15 AND COALESCE(t.external_org_id,'')=fields->>15
    AND COALESCE(t.external_team_id,'')=fields->>16) THEN RETURN false; END IF;
  IF fields->>12='human_session' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
      WHERE s.id=authority_ref AND s.user_id::text=principal AND s.revoked_at IS NULL
      AND s.selected_organization_id=org_id AND s.selected_team_id=team_id AND s.scope_generation::text=current_fence
      AND u.token_version=expected_subject_version);
  ELSIF fields->>12='agent_credential' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.agent_access_credentials c JOIN public.users u ON u.id=c.user_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=team_id AND c.user_id::text=principal
      AND c.token_version::text=current_fence AND c.token_version=expected_subject_version AND u.token_version=expected_subject_version
      AND c.expires_at>statement_timestamp() AND c.revoked_at IS NULL AND c.isolation_state='active');
  ELSIF fields->>12='voice_credential' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.voice_device_credentials c
      JOIN public.users u ON u.id=c.user_id JOIN public.voice_installations i ON i.id=c.installation_id
      JOIN public.auth_sessions s ON s.id::text=c.session_id AND s.user_id=c.user_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=team_id AND c.user_id::text=principal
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
ALTER FUNCTION security.scope_authority_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.scope_authority_active(jsonb) FROM PUBLIC;
CREATE FUNCTION security.verified_team_frame() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $verify$
DECLARE wire text; encoded text; bytes bytea; fields jsonb; key bytea;
  issued_ms bigint; expiry_ms bigint; now_ms bigint; deployment security.scope_deployments;
BEGIN
  wire := current_setting('nessie.scope_assertion',true);
  IF wire IS NULL OR length(wire)>4096 OR wire !~ '^[A-Za-z0-9_-]+\.[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  encoded := translate(split_part(wire,'.',1),'-_','+/');
  bytes := decode(encoded || repeat('=',(4-length(encoded)%4)%4),'base64');
  fields := convert_from(bytes,'UTF8')::jsonb;
  IF jsonb_typeof(fields)<>'array' OR jsonb_array_length(fields)<>21
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE jsonb_typeof(f)<>'string' OR length(f#>>'{}')>512)
    OR fields->>0<>'1' OR fields->>1<>'nessie.team-data.transaction.v1'
    OR fields->>9 NOT IN ('user','agent','service') OR fields->>12 NOT IN ('human_session','agent_credential','voice_credential','job_claim','sweep_claim')
    OR fields->>20 !~ '^[A-Za-z0-9_.-]{1,64}$' OR fields->>19 !~ '^[0-9a-f-]{36}$' THEN RETURN NULL; END IF;
  SELECT * INTO deployment FROM security.scope_deployments WHERE singleton AND active;
  SELECT k.key_material INTO key FROM security.scope_signing_keys k WHERE k.key_id=fields->>20
    AND k.revoked_at IS NULL AND k.not_before<=statement_timestamp() AND k.expires_at>statement_timestamp();
  IF key IS NULL OR deployment.audience IS NULL
    OR encode(public.hmac(bytes,key,'sha256'),'hex')<>split_part(wire,'.',2)
    OR fields->>2<>deployment.audience OR fields->>3<>current_database()
    OR fields->>3<>deployment.database_name::text OR fields->>4<>deployment.database_oid::text
    OR deployment.database_oid<>(SELECT oid FROM pg_database WHERE datname=current_database())
    OR fields->>5<>pg_backend_pid()::text OR fields->>6<>pg_current_xact_id()::text THEN RETURN NULL; END IF;
  issued_ms := (fields->>17)::bigint; expiry_ms := (fields->>18)::bigint;
  now_ms := floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
  IF issued_ms>now_ms+1000 OR issued_ms<now_ms-30000 OR expiry_ms<=now_ms OR expiry_ms<=issued_ms
    OR expiry_ms-issued_ms>30000 THEN RETURN NULL; END IF;
  RETURN fields;
EXCEPTION WHEN data_exception OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN NULL;
END $verify$;
ALTER FUNCTION security.verified_team_frame() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.verified_team_frame() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.verified_team_frame() TO nessie_dispatch_broker_owner;
CREATE OR REPLACE FUNCTION security.verified_scope() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $verify$
DECLARE fields jsonb := security.verified_team_frame(); extra jsonb := '{}'::jsonb;
BEGIN
  IF fields IS NULL OR NOT security.scope_authority_active(fields) THEN RETURN NULL; END IF;
  IF fields->>12='job_claim' THEN
    IF to_regprocedure('security.job_scope_metadata(jsonb)') IS NULL THEN RETURN NULL; END IF;
    extra := security.job_scope_metadata(fields);
  ELSIF fields->>12='sweep_claim' THEN
    extra := security.sweep_scope_metadata(fields);
  END IF;
  IF extra IS NULL OR jsonb_typeof(extra)<>'object' THEN RETURN NULL; END IF;
  -- Metadata may add only compiled source/claim/effect fields; never replace the signed owner/principal/fence.
  extra := extra - ARRAY['organizationId','teamId','principalKind','principalId','subjectVersion','authorityKind',
    'authorityRef','authorityFence','externalOrganizationId','externalTeamId','expiresAt'];
  RETURN extra || jsonb_build_object('organizationId',fields->>7,'teamId',fields->>8,'principalKind',fields->>9,
    'principalId',fields->>10,'subjectVersion',fields->>11,'authorityKind',fields->>12,
    'authorityRef',fields->>13,'authorityFence',fields->>14,'externalOrganizationId',NULLIF(fields->>15,''),
    'externalTeamId',NULLIF(fields->>16,''),'expiresAt',(fields->>18)::bigint);
EXCEPTION WHEN data_exception OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN NULL;
END $verify$;
ALTER FUNCTION security.verified_scope() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.verified_scope() FROM PUBLIC;

CREATE FUNCTION security.sweep_row_permitted(target_table text,row_metadata jsonb,operation text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $closed$
 SELECT false
$closed$;
REVOKE ALL ON FUNCTION security.sweep_row_permitted(text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.sweep_row_permitted(text,jsonb,text) TO nessie_runtime;
CREATE FUNCTION security.scope_row_permitted(target_table text,row_metadata jsonb,operation text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $effects$
DECLARE scope jsonb := security.verified_scope();
BEGIN
 IF scope IS NULL THEN RETURN false; END IF;
 IF scope->>'authorityKind'<>'sweep_claim' THEN RETURN true; END IF;
 IF scope->>'scopeMode'='configured' AND scope->>'principalKind'='user' THEN RETURN true; END IF;
 IF scope->>'scopeMode'<>'mechanical' OR scope->>'principalKind'<>'service' THEN RETURN false; END IF;
 RETURN security.sweep_row_permitted(target_table,row_metadata,operation);
END $effects$;
REVOKE ALL ON FUNCTION security.scope_row_permitted(text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.scope_row_permitted(text,jsonb,text) TO nessie_runtime;
