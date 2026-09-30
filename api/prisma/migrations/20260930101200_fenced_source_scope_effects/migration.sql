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
DROP POLICY exact_team ON public."product_account_links";
CREATE POLICY exact_team_select ON public."product_account_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_account_links',to_jsonb(product_account_links),'select'));
CREATE POLICY exact_team_insert ON public."product_account_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_account_links',to_jsonb(product_account_links),'insert'));
CREATE POLICY exact_team_update ON public."product_account_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_account_links',to_jsonb(product_account_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_account_links',to_jsonb(product_account_links),'update'));
CREATE POLICY exact_team_delete ON public."product_account_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_account_links',to_jsonb(product_account_links),'delete'));
DROP POLICY exact_team ON public."product_team_enablements";
CREATE POLICY exact_team_select ON public."product_team_enablements" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_team_enablements',to_jsonb(product_team_enablements),'select'));
CREATE POLICY exact_team_insert ON public."product_team_enablements" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_team_enablements',to_jsonb(product_team_enablements),'insert'));
CREATE POLICY exact_team_update ON public."product_team_enablements" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_team_enablements',to_jsonb(product_team_enablements),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_team_enablements',to_jsonb(product_team_enablements),'update'));
CREATE POLICY exact_team_delete ON public."product_team_enablements" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_team_enablements',to_jsonb(product_team_enablements),'delete'));
DROP POLICY exact_team ON public."product_integration_runs";
CREATE POLICY exact_team_select ON public."product_integration_runs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_integration_runs',to_jsonb(product_integration_runs),'select'));
CREATE POLICY exact_team_insert ON public."product_integration_runs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_integration_runs',to_jsonb(product_integration_runs),'insert'));
CREATE POLICY exact_team_update ON public."product_integration_runs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_integration_runs',to_jsonb(product_integration_runs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_integration_runs',to_jsonb(product_integration_runs),'update'));
CREATE POLICY exact_team_delete ON public."product_integration_runs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_integration_runs',to_jsonb(product_integration_runs),'delete'));
DROP POLICY exact_team ON public."projects";
CREATE POLICY exact_team_select ON public."projects" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('projects',to_jsonb(projects),'select'));
CREATE POLICY exact_team_insert ON public."projects" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('projects',to_jsonb(projects),'insert'));
CREATE POLICY exact_team_update ON public."projects" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('projects',to_jsonb(projects),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('projects',to_jsonb(projects),'update'));
CREATE POLICY exact_team_delete ON public."projects" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('projects',to_jsonb(projects),'delete'));
DROP POLICY exact_team ON public."task_field_definitions";
CREATE POLICY exact_team_select ON public."task_field_definitions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_field_definitions',to_jsonb(task_field_definitions),'select'));
CREATE POLICY exact_team_insert ON public."task_field_definitions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_field_definitions',to_jsonb(task_field_definitions),'insert'));
CREATE POLICY exact_team_update ON public."task_field_definitions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_field_definitions',to_jsonb(task_field_definitions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_field_definitions',to_jsonb(task_field_definitions),'update'));
CREATE POLICY exact_team_delete ON public."task_field_definitions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_field_definitions',to_jsonb(task_field_definitions),'delete'));
DROP POLICY exact_team ON public."boards";
CREATE POLICY exact_team_select ON public."boards" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('boards',to_jsonb(boards),'select'));
CREATE POLICY exact_team_insert ON public."boards" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('boards',to_jsonb(boards),'insert'));
CREATE POLICY exact_team_update ON public."boards" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('boards',to_jsonb(boards),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('boards',to_jsonb(boards),'update'));
CREATE POLICY exact_team_delete ON public."boards" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('boards',to_jsonb(boards),'delete'));
DROP POLICY exact_team ON public."board_share_publications";
CREATE POLICY exact_team_select ON public."board_share_publications" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_share_publications',to_jsonb(board_share_publications),'select'));
CREATE POLICY exact_team_insert ON public."board_share_publications" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_share_publications',to_jsonb(board_share_publications),'insert'));
CREATE POLICY exact_team_update ON public."board_share_publications" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_share_publications',to_jsonb(board_share_publications),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_share_publications',to_jsonb(board_share_publications),'update'));
CREATE POLICY exact_team_delete ON public."board_share_publications" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_share_publications',to_jsonb(board_share_publications),'delete'));
DROP POLICY exact_team ON public."board_shared_fields";
CREATE POLICY exact_team_select ON public."board_shared_fields" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_fields',to_jsonb(board_shared_fields),'select'));
CREATE POLICY exact_team_insert ON public."board_shared_fields" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_fields',to_jsonb(board_shared_fields),'insert'));
CREATE POLICY exact_team_update ON public."board_shared_fields" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_fields',to_jsonb(board_shared_fields),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_fields',to_jsonb(board_shared_fields),'update'));
CREATE POLICY exact_team_delete ON public."board_shared_fields" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_fields',to_jsonb(board_shared_fields),'delete'));
DROP POLICY exact_team ON public."board_shared_iterations";
CREATE POLICY exact_team_select ON public."board_shared_iterations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_iterations',to_jsonb(board_shared_iterations),'select'));
CREATE POLICY exact_team_insert ON public."board_shared_iterations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_iterations',to_jsonb(board_shared_iterations),'insert'));
CREATE POLICY exact_team_update ON public."board_shared_iterations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_iterations',to_jsonb(board_shared_iterations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_iterations',to_jsonb(board_shared_iterations),'update'));
CREATE POLICY exact_team_delete ON public."board_shared_iterations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_iterations',to_jsonb(board_shared_iterations),'delete'));
DROP POLICY exact_team ON public."board_shared_resources";
CREATE POLICY exact_team_select ON public."board_shared_resources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_resources',to_jsonb(board_shared_resources),'select'));
CREATE POLICY exact_team_insert ON public."board_shared_resources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_resources',to_jsonb(board_shared_resources),'insert'));
CREATE POLICY exact_team_update ON public."board_shared_resources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_resources',to_jsonb(board_shared_resources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_resources',to_jsonb(board_shared_resources),'update'));
CREATE POLICY exact_team_delete ON public."board_shared_resources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_shared_resources',to_jsonb(board_shared_resources),'delete'));
DROP POLICY exact_team ON public."board_watchers";
CREATE POLICY exact_team_select ON public."board_watchers" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watchers',to_jsonb(board_watchers),'select'));
CREATE POLICY exact_team_insert ON public."board_watchers" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watchers',to_jsonb(board_watchers),'insert'));
CREATE POLICY exact_team_update ON public."board_watchers" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watchers',to_jsonb(board_watchers),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watchers',to_jsonb(board_watchers),'update'));
CREATE POLICY exact_team_delete ON public."board_watchers" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watchers',to_jsonb(board_watchers),'delete'));
DROP POLICY exact_team ON public."board_watch_notifications";
CREATE POLICY exact_team_select ON public."board_watch_notifications" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watch_notifications',to_jsonb(board_watch_notifications),'select'));
CREATE POLICY exact_team_insert ON public."board_watch_notifications" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watch_notifications',to_jsonb(board_watch_notifications),'insert'));
CREATE POLICY exact_team_update ON public."board_watch_notifications" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watch_notifications',to_jsonb(board_watch_notifications),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watch_notifications',to_jsonb(board_watch_notifications),'update'));
CREATE POLICY exact_team_delete ON public."board_watch_notifications" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_watch_notifications',to_jsonb(board_watch_notifications),'delete'));
DROP POLICY exact_team ON public."board_columns";
CREATE POLICY exact_team_select ON public."board_columns" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_columns',to_jsonb(board_columns),'select'));
CREATE POLICY exact_team_insert ON public."board_columns" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_columns',to_jsonb(board_columns),'insert'));
CREATE POLICY exact_team_update ON public."board_columns" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_columns',to_jsonb(board_columns),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_columns',to_jsonb(board_columns),'update'));
CREATE POLICY exact_team_delete ON public."board_columns" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_columns',to_jsonb(board_columns),'delete'));
DROP POLICY exact_team ON public."task_board_placements";
CREATE POLICY exact_team_select ON public."task_board_placements" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_board_placements',to_jsonb(task_board_placements),'select'));
CREATE POLICY exact_team_insert ON public."task_board_placements" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_board_placements',to_jsonb(task_board_placements),'insert'));
CREATE POLICY exact_team_update ON public."task_board_placements" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_board_placements',to_jsonb(task_board_placements),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_board_placements',to_jsonb(task_board_placements),'update'));
CREATE POLICY exact_team_delete ON public."task_board_placements" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_board_placements',to_jsonb(task_board_placements),'delete'));
DROP POLICY exact_team ON public."board_source_connections";
CREATE POLICY exact_team_select ON public."board_source_connections" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connections',to_jsonb(board_source_connections),'select'));
CREATE POLICY exact_team_insert ON public."board_source_connections" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connections',to_jsonb(board_source_connections),'insert'));
CREATE POLICY exact_team_update ON public."board_source_connections" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connections',to_jsonb(board_source_connections),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connections',to_jsonb(board_source_connections),'update'));
CREATE POLICY exact_team_delete ON public."board_source_connections" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connections',to_jsonb(board_source_connections),'delete'));
DROP POLICY exact_team ON public."board_source_connection_credentials";
CREATE POLICY exact_team_select ON public."board_source_connection_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connection_credentials',to_jsonb(board_source_connection_credentials),'select'));
CREATE POLICY exact_team_insert ON public."board_source_connection_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connection_credentials',to_jsonb(board_source_connection_credentials),'insert'));
CREATE POLICY exact_team_update ON public."board_source_connection_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connection_credentials',to_jsonb(board_source_connection_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connection_credentials',to_jsonb(board_source_connection_credentials),'update'));
CREATE POLICY exact_team_delete ON public."board_source_connection_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_connection_credentials',to_jsonb(board_source_connection_credentials),'delete'));
DROP POLICY exact_team ON public."board_source_oauth_states";
CREATE POLICY exact_team_select ON public."board_source_oauth_states" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_oauth_states',to_jsonb(board_source_oauth_states),'select'));
CREATE POLICY exact_team_insert ON public."board_source_oauth_states" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_oauth_states',to_jsonb(board_source_oauth_states),'insert'));
CREATE POLICY exact_team_update ON public."board_source_oauth_states" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_oauth_states',to_jsonb(board_source_oauth_states),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_oauth_states',to_jsonb(board_source_oauth_states),'update'));
CREATE POLICY exact_team_delete ON public."board_source_oauth_states" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_oauth_states',to_jsonb(board_source_oauth_states),'delete'));
DROP POLICY exact_team ON public."board_sources";
CREATE POLICY exact_team_select ON public."board_sources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_sources',to_jsonb(board_sources),'select'));
CREATE POLICY exact_team_insert ON public."board_sources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_sources',to_jsonb(board_sources),'insert'));
CREATE POLICY exact_team_update ON public."board_sources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_sources',to_jsonb(board_sources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_sources',to_jsonb(board_sources),'update'));
CREATE POLICY exact_team_delete ON public."board_sources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_sources',to_jsonb(board_sources),'delete'));
DROP POLICY exact_team ON public."task_external_links";
CREATE POLICY exact_team_select ON public."task_external_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_links',to_jsonb(task_external_links),'select'));
CREATE POLICY exact_team_insert ON public."task_external_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_links',to_jsonb(task_external_links),'insert'));
CREATE POLICY exact_team_update ON public."task_external_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_links',to_jsonb(task_external_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_links',to_jsonb(task_external_links),'update'));
CREATE POLICY exact_team_delete ON public."task_external_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_links',to_jsonb(task_external_links),'delete'));
DROP POLICY exact_team ON public."task_labels";
CREATE POLICY exact_team_select ON public."task_labels" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_labels',to_jsonb(task_labels),'select'));
CREATE POLICY exact_team_insert ON public."task_labels" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_labels',to_jsonb(task_labels),'insert'));
CREATE POLICY exact_team_update ON public."task_labels" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_labels',to_jsonb(task_labels),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_labels',to_jsonb(task_labels),'update'));
CREATE POLICY exact_team_delete ON public."task_labels" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_labels',to_jsonb(task_labels),'delete'));
DROP POLICY exact_team ON public."task_types";
CREATE POLICY exact_team_select ON public."task_types" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_types',to_jsonb(task_types),'select'));
CREATE POLICY exact_team_insert ON public."task_types" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_types',to_jsonb(task_types),'insert'));
CREATE POLICY exact_team_update ON public."task_types" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_types',to_jsonb(task_types),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_types',to_jsonb(task_types),'update'));
CREATE POLICY exact_team_delete ON public."task_types" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_types',to_jsonb(task_types),'delete'));
DROP POLICY exact_team ON public."task_label_links";
CREATE POLICY exact_team_select ON public."task_label_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_label_links',to_jsonb(task_label_links),'select'));
CREATE POLICY exact_team_insert ON public."task_label_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_label_links',to_jsonb(task_label_links),'insert'));
CREATE POLICY exact_team_update ON public."task_label_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_label_links',to_jsonb(task_label_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_label_links',to_jsonb(task_label_links),'update'));
CREATE POLICY exact_team_delete ON public."task_label_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_label_links',to_jsonb(task_label_links),'delete'));
DROP POLICY exact_team ON public."task_comments";
CREATE POLICY exact_team_select ON public."task_comments" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_comments',to_jsonb(task_comments),'select'));
CREATE POLICY exact_team_insert ON public."task_comments" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_comments',to_jsonb(task_comments),'insert'));
CREATE POLICY exact_team_update ON public."task_comments" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_comments',to_jsonb(task_comments),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_comments',to_jsonb(task_comments),'update'));
CREATE POLICY exact_team_delete ON public."task_comments" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_comments',to_jsonb(task_comments),'delete'));
DROP POLICY exact_team ON public."task_external_assets";
CREATE POLICY exact_team_select ON public."task_external_assets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_assets',to_jsonb(task_external_assets),'select'));
CREATE POLICY exact_team_insert ON public."task_external_assets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_assets',to_jsonb(task_external_assets),'insert'));
CREATE POLICY exact_team_update ON public."task_external_assets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_assets',to_jsonb(task_external_assets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_assets',to_jsonb(task_external_assets),'update'));
CREATE POLICY exact_team_delete ON public."task_external_assets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_external_assets',to_jsonb(task_external_assets),'delete'));
DROP POLICY exact_team ON public."board_source_identity_links";
CREATE POLICY exact_team_select ON public."board_source_identity_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_identity_links',to_jsonb(board_source_identity_links),'select'));
CREATE POLICY exact_team_insert ON public."board_source_identity_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_identity_links',to_jsonb(board_source_identity_links),'insert'));
CREATE POLICY exact_team_update ON public."board_source_identity_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_identity_links',to_jsonb(board_source_identity_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_identity_links',to_jsonb(board_source_identity_links),'update'));
CREATE POLICY exact_team_delete ON public."board_source_identity_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('board_source_identity_links',to_jsonb(board_source_identity_links),'delete'));
DROP POLICY exact_team ON public."iterations";
CREATE POLICY exact_team_select ON public."iterations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('iterations',to_jsonb(iterations),'select'));
CREATE POLICY exact_team_insert ON public."iterations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('iterations',to_jsonb(iterations),'insert'));
CREATE POLICY exact_team_update ON public."iterations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('iterations',to_jsonb(iterations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('iterations',to_jsonb(iterations),'update'));
CREATE POLICY exact_team_delete ON public."iterations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('iterations',to_jsonb(iterations),'delete'));
DROP POLICY exact_team ON public."project_members";
CREATE POLICY exact_team_select ON public."project_members" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('project_members',to_jsonb(project_members),'select'));
CREATE POLICY exact_team_insert ON public."project_members" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('project_members',to_jsonb(project_members),'insert'));
CREATE POLICY exact_team_update ON public."project_members" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('project_members',to_jsonb(project_members),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('project_members',to_jsonb(project_members),'update'));
CREATE POLICY exact_team_delete ON public."project_members" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('project_members',to_jsonb(project_members),'delete'));
DROP POLICY exact_team ON public."team_inference_model_availability";
CREATE POLICY exact_team_select ON public."team_inference_model_availability" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('team_inference_model_availability',to_jsonb(team_inference_model_availability),'select'));
CREATE POLICY exact_team_insert ON public."team_inference_model_availability" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('team_inference_model_availability',to_jsonb(team_inference_model_availability),'insert'));
CREATE POLICY exact_team_update ON public."team_inference_model_availability" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('team_inference_model_availability',to_jsonb(team_inference_model_availability),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('team_inference_model_availability',to_jsonb(team_inference_model_availability),'update'));
CREATE POLICY exact_team_delete ON public."team_inference_model_availability" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('team_inference_model_availability',to_jsonb(team_inference_model_availability),'delete'));
DROP POLICY exact_team ON public."channels";
CREATE POLICY exact_team_select ON public."channels" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channels',to_jsonb(channels),'select'));
CREATE POLICY exact_team_insert ON public."channels" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channels',to_jsonb(channels),'insert'));
CREATE POLICY exact_team_update ON public."channels" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channels',to_jsonb(channels),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channels',to_jsonb(channels),'update'));
CREATE POLICY exact_team_delete ON public."channels" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channels',to_jsonb(channels),'delete'));
DROP POLICY exact_team ON public."channel_members";
CREATE POLICY exact_team_select ON public."channel_members" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channel_members',to_jsonb(channel_members),'select'));
CREATE POLICY exact_team_insert ON public."channel_members" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channel_members',to_jsonb(channel_members),'insert'));
CREATE POLICY exact_team_update ON public."channel_members" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channel_members',to_jsonb(channel_members),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channel_members',to_jsonb(channel_members),'update'));
CREATE POLICY exact_team_delete ON public."channel_members" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('channel_members',to_jsonb(channel_members),'delete'));
DROP POLICY exact_team ON public."threads";
CREATE POLICY exact_team_select ON public."threads" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('threads',to_jsonb(threads),'select'));
CREATE POLICY exact_team_insert ON public."threads" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('threads',to_jsonb(threads),'insert'));
CREATE POLICY exact_team_update ON public."threads" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('threads',to_jsonb(threads),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('threads',to_jsonb(threads),'update'));
CREATE POLICY exact_team_delete ON public."threads" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('threads',to_jsonb(threads),'delete'));
DROP POLICY exact_team ON public."thread_read_states";
CREATE POLICY exact_team_select ON public."thread_read_states" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_read_states',to_jsonb(thread_read_states),'select'));
CREATE POLICY exact_team_insert ON public."thread_read_states" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_read_states',to_jsonb(thread_read_states),'insert'));
CREATE POLICY exact_team_update ON public."thread_read_states" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_read_states',to_jsonb(thread_read_states),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_read_states',to_jsonb(thread_read_states),'update'));
CREATE POLICY exact_team_delete ON public."thread_read_states" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_read_states',to_jsonb(thread_read_states),'delete'));
DROP POLICY exact_team ON public."message_conversation_read_states";
CREATE POLICY exact_team_select ON public."message_conversation_read_states" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_conversation_read_states',to_jsonb(message_conversation_read_states),'select'));
CREATE POLICY exact_team_insert ON public."message_conversation_read_states" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_conversation_read_states',to_jsonb(message_conversation_read_states),'insert'));
CREATE POLICY exact_team_update ON public."message_conversation_read_states" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_conversation_read_states',to_jsonb(message_conversation_read_states),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_conversation_read_states',to_jsonb(message_conversation_read_states),'update'));
CREATE POLICY exact_team_delete ON public."message_conversation_read_states" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_conversation_read_states',to_jsonb(message_conversation_read_states),'delete'));
DROP POLICY exact_team ON public."user_alerts";
CREATE POLICY exact_team_select ON public."user_alerts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_alerts',to_jsonb(user_alerts),'select'));
CREATE POLICY exact_team_insert ON public."user_alerts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_alerts',to_jsonb(user_alerts),'insert'));
CREATE POLICY exact_team_update ON public."user_alerts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_alerts',to_jsonb(user_alerts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_alerts',to_jsonb(user_alerts),'update'));
CREATE POLICY exact_team_delete ON public."user_alerts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_alerts',to_jsonb(user_alerts),'delete'));
DROP POLICY exact_team ON public."announcement_deliveries";
CREATE POLICY exact_team_select ON public."announcement_deliveries" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('announcement_deliveries',to_jsonb(announcement_deliveries),'select'));
CREATE POLICY exact_team_insert ON public."announcement_deliveries" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('announcement_deliveries',to_jsonb(announcement_deliveries),'insert'));
CREATE POLICY exact_team_update ON public."announcement_deliveries" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('announcement_deliveries',to_jsonb(announcement_deliveries),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('announcement_deliveries',to_jsonb(announcement_deliveries),'update'));
CREATE POLICY exact_team_delete ON public."announcement_deliveries" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('announcement_deliveries',to_jsonb(announcement_deliveries),'delete'));
DROP POLICY exact_team ON public."thread_stream_events";
CREATE POLICY exact_team_select ON public."thread_stream_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_stream_events',to_jsonb(thread_stream_events),'select'));
CREATE POLICY exact_team_insert ON public."thread_stream_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_stream_events',to_jsonb(thread_stream_events),'insert'));
CREATE POLICY exact_team_update ON public."thread_stream_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_stream_events',to_jsonb(thread_stream_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_stream_events',to_jsonb(thread_stream_events),'update'));
CREATE POLICY exact_team_delete ON public."thread_stream_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thread_stream_events',to_jsonb(thread_stream_events),'delete'));
DROP POLICY exact_team ON public."realtime_events";
CREATE POLICY exact_team_select ON public."realtime_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('realtime_events',to_jsonb(realtime_events),'select'));
CREATE POLICY exact_team_insert ON public."realtime_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('realtime_events',to_jsonb(realtime_events),'insert'));
CREATE POLICY exact_team_update ON public."realtime_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('realtime_events',to_jsonb(realtime_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('realtime_events',to_jsonb(realtime_events),'update'));
CREATE POLICY exact_team_delete ON public."realtime_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('realtime_events',to_jsonb(realtime_events),'delete'));
DROP POLICY exact_team ON public."user_presence";
CREATE POLICY exact_team_select ON public."user_presence" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_presence',to_jsonb(user_presence),'select'));
CREATE POLICY exact_team_insert ON public."user_presence" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_presence',to_jsonb(user_presence),'insert'));
CREATE POLICY exact_team_update ON public."user_presence" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_presence',to_jsonb(user_presence),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_presence',to_jsonb(user_presence),'update'));
CREATE POLICY exact_team_delete ON public."user_presence" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_presence',to_jsonb(user_presence),'delete'));
DROP POLICY exact_team ON public."user_push_surface_presence";
CREATE POLICY exact_team_select ON public."user_push_surface_presence" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_push_surface_presence',to_jsonb(user_push_surface_presence),'select'));
CREATE POLICY exact_team_insert ON public."user_push_surface_presence" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_push_surface_presence',to_jsonb(user_push_surface_presence),'insert'));
CREATE POLICY exact_team_update ON public."user_push_surface_presence" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_push_surface_presence',to_jsonb(user_push_surface_presence),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_push_surface_presence',to_jsonb(user_push_surface_presence),'update'));
CREATE POLICY exact_team_delete ON public."user_push_surface_presence" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_push_surface_presence',to_jsonb(user_push_surface_presence),'delete'));
DROP POLICY exact_team ON public."user_statuses";
CREATE POLICY exact_team_select ON public."user_statuses" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_statuses',to_jsonb(user_statuses),'select'));
CREATE POLICY exact_team_insert ON public."user_statuses" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_statuses',to_jsonb(user_statuses),'insert'));
CREATE POLICY exact_team_update ON public."user_statuses" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_statuses',to_jsonb(user_statuses),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_statuses',to_jsonb(user_statuses),'update'));
CREATE POLICY exact_team_delete ON public."user_statuses" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_statuses',to_jsonb(user_statuses),'delete'));
DROP POLICY exact_team ON public."user_status_schedules";
CREATE POLICY exact_team_select ON public."user_status_schedules" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_schedules',to_jsonb(user_status_schedules),'select'));
CREATE POLICY exact_team_insert ON public."user_status_schedules" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_schedules',to_jsonb(user_status_schedules),'insert'));
CREATE POLICY exact_team_update ON public."user_status_schedules" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_schedules',to_jsonb(user_status_schedules),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_schedules',to_jsonb(user_status_schedules),'update'));
CREATE POLICY exact_team_delete ON public."user_status_schedules" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_schedules',to_jsonb(user_status_schedules),'delete'));
DROP POLICY exact_team ON public."user_status_rules";
CREATE POLICY exact_team_select ON public."user_status_rules" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_rules',to_jsonb(user_status_rules),'select'));
CREATE POLICY exact_team_insert ON public."user_status_rules" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_rules',to_jsonb(user_status_rules),'insert'));
CREATE POLICY exact_team_update ON public."user_status_rules" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_rules',to_jsonb(user_status_rules),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_rules',to_jsonb(user_status_rules),'update'));
CREATE POLICY exact_team_delete ON public."user_status_rules" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('user_status_rules',to_jsonb(user_status_rules),'delete'));
DROP POLICY exact_team ON public."messages";
CREATE POLICY exact_team_select ON public."messages" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('messages',to_jsonb(messages),'select'));
CREATE POLICY exact_team_insert ON public."messages" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('messages',to_jsonb(messages),'insert'));
CREATE POLICY exact_team_update ON public."messages" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('messages',to_jsonb(messages),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('messages',to_jsonb(messages),'update'));
CREATE POLICY exact_team_delete ON public."messages" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('messages',to_jsonb(messages),'delete'));
DROP POLICY exact_team ON public."message_embeddings";
CREATE POLICY exact_team_select ON public."message_embeddings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_embeddings',to_jsonb(message_embeddings),'select'));
CREATE POLICY exact_team_insert ON public."message_embeddings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_embeddings',to_jsonb(message_embeddings),'insert'));
CREATE POLICY exact_team_update ON public."message_embeddings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_embeddings',to_jsonb(message_embeddings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_embeddings',to_jsonb(message_embeddings),'update'));
CREATE POLICY exact_team_delete ON public."message_embeddings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_embeddings',to_jsonb(message_embeddings),'delete'));
DROP POLICY exact_team ON public."message_basis_scopes";
CREATE POLICY exact_team_select ON public."message_basis_scopes" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_basis_scopes',to_jsonb(message_basis_scopes),'select'));
CREATE POLICY exact_team_insert ON public."message_basis_scopes" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_basis_scopes',to_jsonb(message_basis_scopes),'insert'));
CREATE POLICY exact_team_update ON public."message_basis_scopes" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_basis_scopes',to_jsonb(message_basis_scopes),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_basis_scopes',to_jsonb(message_basis_scopes),'update'));
CREATE POLICY exact_team_delete ON public."message_basis_scopes" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_basis_scopes',to_jsonb(message_basis_scopes),'delete'));
DROP POLICY exact_team ON public."run_checkpoint_disclosure_sources";
CREATE POLICY exact_team_select ON public."run_checkpoint_disclosure_sources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoint_disclosure_sources',to_jsonb(run_checkpoint_disclosure_sources),'select'));
CREATE POLICY exact_team_insert ON public."run_checkpoint_disclosure_sources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoint_disclosure_sources',to_jsonb(run_checkpoint_disclosure_sources),'insert'));
CREATE POLICY exact_team_update ON public."run_checkpoint_disclosure_sources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoint_disclosure_sources',to_jsonb(run_checkpoint_disclosure_sources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoint_disclosure_sources',to_jsonb(run_checkpoint_disclosure_sources),'update'));
CREATE POLICY exact_team_delete ON public."run_checkpoint_disclosure_sources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoint_disclosure_sources',to_jsonb(run_checkpoint_disclosure_sources),'delete'));
DROP POLICY exact_team ON public."thought_disclosure_sources";
CREATE POLICY exact_team_select ON public."thought_disclosure_sources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_disclosure_sources',to_jsonb(thought_disclosure_sources),'select'));
CREATE POLICY exact_team_insert ON public."thought_disclosure_sources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_disclosure_sources',to_jsonb(thought_disclosure_sources),'insert'));
CREATE POLICY exact_team_update ON public."thought_disclosure_sources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_disclosure_sources',to_jsonb(thought_disclosure_sources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_disclosure_sources',to_jsonb(thought_disclosure_sources),'update'));
CREATE POLICY exact_team_delete ON public."thought_disclosure_sources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_disclosure_sources',to_jsonb(thought_disclosure_sources),'delete'));
DROP POLICY exact_team ON public."message_disclosure_sources";
CREATE POLICY exact_team_select ON public."message_disclosure_sources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_disclosure_sources',to_jsonb(message_disclosure_sources),'select'));
CREATE POLICY exact_team_insert ON public."message_disclosure_sources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_disclosure_sources',to_jsonb(message_disclosure_sources),'insert'));
CREATE POLICY exact_team_update ON public."message_disclosure_sources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_disclosure_sources',to_jsonb(message_disclosure_sources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_disclosure_sources',to_jsonb(message_disclosure_sources),'update'));
CREATE POLICY exact_team_delete ON public."message_disclosure_sources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_disclosure_sources',to_jsonb(message_disclosure_sources),'delete'));
DROP POLICY exact_team ON public."disclosure_grants";
CREATE POLICY exact_team_select ON public."disclosure_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('disclosure_grants',to_jsonb(disclosure_grants),'select'));
CREATE POLICY exact_team_insert ON public."disclosure_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('disclosure_grants',to_jsonb(disclosure_grants),'insert'));
CREATE POLICY exact_team_update ON public."disclosure_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('disclosure_grants',to_jsonb(disclosure_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('disclosure_grants',to_jsonb(disclosure_grants),'update'));
CREATE POLICY exact_team_delete ON public."disclosure_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('disclosure_grants',to_jsonb(disclosure_grants),'delete'));
DROP POLICY exact_team ON public."scope_disclosure_grants";
CREATE POLICY exact_team_select ON public."scope_disclosure_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('scope_disclosure_grants',to_jsonb(scope_disclosure_grants),'select'));
CREATE POLICY exact_team_insert ON public."scope_disclosure_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('scope_disclosure_grants',to_jsonb(scope_disclosure_grants),'insert'));
CREATE POLICY exact_team_update ON public."scope_disclosure_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('scope_disclosure_grants',to_jsonb(scope_disclosure_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('scope_disclosure_grants',to_jsonb(scope_disclosure_grants),'update'));
CREATE POLICY exact_team_delete ON public."scope_disclosure_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('scope_disclosure_grants',to_jsonb(scope_disclosure_grants),'delete'));
DROP POLICY exact_team ON public."run_basis_scopes";
CREATE POLICY exact_team_select ON public."run_basis_scopes" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_basis_scopes',to_jsonb(run_basis_scopes),'select'));
CREATE POLICY exact_team_insert ON public."run_basis_scopes" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_basis_scopes',to_jsonb(run_basis_scopes),'insert'));
CREATE POLICY exact_team_update ON public."run_basis_scopes" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_basis_scopes',to_jsonb(run_basis_scopes),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_basis_scopes',to_jsonb(run_basis_scopes),'update'));
CREATE POLICY exact_team_delete ON public."run_basis_scopes" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_basis_scopes',to_jsonb(run_basis_scopes),'delete'));
DROP POLICY exact_team ON public."message_thread_follows";
CREATE POLICY exact_team_select ON public."message_thread_follows" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_thread_follows',to_jsonb(message_thread_follows),'select'));
CREATE POLICY exact_team_insert ON public."message_thread_follows" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_thread_follows',to_jsonb(message_thread_follows),'insert'));
CREATE POLICY exact_team_update ON public."message_thread_follows" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_thread_follows',to_jsonb(message_thread_follows),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_thread_follows',to_jsonb(message_thread_follows),'update'));
CREATE POLICY exact_team_delete ON public."message_thread_follows" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_thread_follows',to_jsonb(message_thread_follows),'delete'));
DROP POLICY exact_team ON public."message_reactions";
CREATE POLICY exact_team_select ON public."message_reactions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_reactions',to_jsonb(message_reactions),'select'));
CREATE POLICY exact_team_insert ON public."message_reactions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_reactions',to_jsonb(message_reactions),'insert'));
CREATE POLICY exact_team_update ON public."message_reactions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_reactions',to_jsonb(message_reactions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_reactions',to_jsonb(message_reactions),'update'));
CREATE POLICY exact_team_delete ON public."message_reactions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('message_reactions',to_jsonb(message_reactions),'delete'));
DROP POLICY exact_team ON public."favorites";
CREATE POLICY exact_team_select ON public."favorites" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('favorites',to_jsonb(favorites),'select'));
CREATE POLICY exact_team_insert ON public."favorites" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('favorites',to_jsonb(favorites),'insert'));
CREATE POLICY exact_team_update ON public."favorites" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('favorites',to_jsonb(favorites),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('favorites',to_jsonb(favorites),'update'));
CREATE POLICY exact_team_delete ON public."favorites" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('favorites',to_jsonb(favorites),'delete'));
DROP POLICY exact_team ON public."agents";
CREATE POLICY exact_team_select ON public."agents" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agents',to_jsonb(agents),'select'));
CREATE POLICY exact_team_insert ON public."agents" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agents',to_jsonb(agents),'insert'));
CREATE POLICY exact_team_update ON public."agents" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agents',to_jsonb(agents),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agents',to_jsonb(agents),'update'));
CREATE POLICY exact_team_delete ON public."agents" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agents',to_jsonb(agents),'delete'));
DROP POLICY exact_team ON public."agent_specialists";
CREATE POLICY exact_team_select ON public."agent_specialists" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialists',to_jsonb(agent_specialists),'select'));
CREATE POLICY exact_team_insert ON public."agent_specialists" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialists',to_jsonb(agent_specialists),'insert'));
CREATE POLICY exact_team_update ON public."agent_specialists" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialists',to_jsonb(agent_specialists),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialists',to_jsonb(agent_specialists),'update'));
CREATE POLICY exact_team_delete ON public."agent_specialists" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialists',to_jsonb(agent_specialists),'delete'));
DROP POLICY exact_team ON public."agent_specialist_graph_revisions";
CREATE POLICY exact_team_select ON public."agent_specialist_graph_revisions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialist_graph_revisions',to_jsonb(agent_specialist_graph_revisions),'select'));
CREATE POLICY exact_team_insert ON public."agent_specialist_graph_revisions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialist_graph_revisions',to_jsonb(agent_specialist_graph_revisions),'insert'));
CREATE POLICY exact_team_update ON public."agent_specialist_graph_revisions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialist_graph_revisions',to_jsonb(agent_specialist_graph_revisions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialist_graph_revisions',to_jsonb(agent_specialist_graph_revisions),'update'));
CREATE POLICY exact_team_delete ON public."agent_specialist_graph_revisions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_specialist_graph_revisions',to_jsonb(agent_specialist_graph_revisions),'delete'));
DROP POLICY exact_team ON public."agent_delegations";
CREATE POLICY exact_team_select ON public."agent_delegations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_delegations',to_jsonb(agent_delegations),'select'));
CREATE POLICY exact_team_insert ON public."agent_delegations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_delegations',to_jsonb(agent_delegations),'insert'));
CREATE POLICY exact_team_update ON public."agent_delegations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_delegations',to_jsonb(agent_delegations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_delegations',to_jsonb(agent_delegations),'update'));
CREATE POLICY exact_team_delete ON public."agent_delegations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_delegations',to_jsonb(agent_delegations),'delete'));
DROP POLICY exact_team ON public."outcome_jobs";
CREATE POLICY exact_team_select ON public."outcome_jobs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_jobs',to_jsonb(outcome_jobs),'select'));
CREATE POLICY exact_team_insert ON public."outcome_jobs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_jobs',to_jsonb(outcome_jobs),'insert'));
CREATE POLICY exact_team_update ON public."outcome_jobs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_jobs',to_jsonb(outcome_jobs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_jobs',to_jsonb(outcome_jobs),'update'));
CREATE POLICY exact_team_delete ON public."outcome_jobs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_jobs',to_jsonb(outcome_jobs),'delete'));
DROP POLICY exact_team ON public."outcome_job_setup_revisions";
CREATE POLICY exact_team_select ON public."outcome_job_setup_revisions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_setup_revisions',to_jsonb(outcome_job_setup_revisions),'select'));
CREATE POLICY exact_team_insert ON public."outcome_job_setup_revisions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_setup_revisions',to_jsonb(outcome_job_setup_revisions),'insert'));
CREATE POLICY exact_team_update ON public."outcome_job_setup_revisions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_setup_revisions',to_jsonb(outcome_job_setup_revisions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_setup_revisions',to_jsonb(outcome_job_setup_revisions),'update'));
CREATE POLICY exact_team_delete ON public."outcome_job_setup_revisions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_setup_revisions',to_jsonb(outcome_job_setup_revisions),'delete'));
DROP POLICY exact_team ON public."outcome_job_specialists";
CREATE POLICY exact_team_select ON public."outcome_job_specialists" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_specialists',to_jsonb(outcome_job_specialists),'select'));
CREATE POLICY exact_team_insert ON public."outcome_job_specialists" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_specialists',to_jsonb(outcome_job_specialists),'insert'));
CREATE POLICY exact_team_update ON public."outcome_job_specialists" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_specialists',to_jsonb(outcome_job_specialists),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_specialists',to_jsonb(outcome_job_specialists),'update'));
CREATE POLICY exact_team_delete ON public."outcome_job_specialists" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_specialists',to_jsonb(outcome_job_specialists),'delete'));
DROP POLICY exact_team ON public."outcome_job_configured_agents";
CREATE POLICY exact_team_select ON public."outcome_job_configured_agents" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_configured_agents',to_jsonb(outcome_job_configured_agents),'select'));
CREATE POLICY exact_team_insert ON public."outcome_job_configured_agents" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_configured_agents',to_jsonb(outcome_job_configured_agents),'insert'));
CREATE POLICY exact_team_update ON public."outcome_job_configured_agents" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_configured_agents',to_jsonb(outcome_job_configured_agents),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_configured_agents',to_jsonb(outcome_job_configured_agents),'update'));
CREATE POLICY exact_team_delete ON public."outcome_job_configured_agents" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_configured_agents',to_jsonb(outcome_job_configured_agents),'delete'));
DROP POLICY exact_team ON public."outcome_job_access_blocks";
CREATE POLICY exact_team_select ON public."outcome_job_access_blocks" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_access_blocks',to_jsonb(outcome_job_access_blocks),'select'));
CREATE POLICY exact_team_insert ON public."outcome_job_access_blocks" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_access_blocks',to_jsonb(outcome_job_access_blocks),'insert'));
CREATE POLICY exact_team_update ON public."outcome_job_access_blocks" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_access_blocks',to_jsonb(outcome_job_access_blocks),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_access_blocks',to_jsonb(outcome_job_access_blocks),'update'));
CREATE POLICY exact_team_delete ON public."outcome_job_access_blocks" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_access_blocks',to_jsonb(outcome_job_access_blocks),'delete'));
DROP POLICY exact_team ON public."outcome_job_artifacts";
CREATE POLICY exact_team_select ON public."outcome_job_artifacts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_artifacts',to_jsonb(outcome_job_artifacts),'select'));
CREATE POLICY exact_team_insert ON public."outcome_job_artifacts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_artifacts',to_jsonb(outcome_job_artifacts),'insert'));
CREATE POLICY exact_team_update ON public."outcome_job_artifacts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_artifacts',to_jsonb(outcome_job_artifacts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_artifacts',to_jsonb(outcome_job_artifacts),'update'));
CREATE POLICY exact_team_delete ON public."outcome_job_artifacts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('outcome_job_artifacts',to_jsonb(outcome_job_artifacts),'delete'));
DROP POLICY exact_team ON public."inference_providers";
CREATE POLICY exact_team_select ON public."inference_providers" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROVIDER') AND security.scope_row_permitted('inference_providers',to_jsonb(inference_providers),'select'));
CREATE POLICY exact_team_insert ON public."inference_providers" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROVIDER') AND security.scope_row_permitted('inference_providers',to_jsonb(inference_providers),'insert'));
CREATE POLICY exact_team_update ON public."inference_providers" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROVIDER') AND security.scope_row_permitted('inference_providers',to_jsonb(inference_providers),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROVIDER') AND security.scope_row_permitted('inference_providers',to_jsonb(inference_providers),'update'));
CREATE POLICY exact_team_delete ON public."inference_providers" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROVIDER') AND security.scope_row_permitted('inference_providers',to_jsonb(inference_providers),'delete'));
DROP POLICY exact_team ON public."inference_credential_bindings";
CREATE POLICY exact_team_select ON public."inference_credential_bindings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CREDENTIAL') AND security.scope_row_permitted('inference_credential_bindings',to_jsonb(inference_credential_bindings),'select'));
CREATE POLICY exact_team_insert ON public."inference_credential_bindings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CREDENTIAL') AND security.scope_row_permitted('inference_credential_bindings',to_jsonb(inference_credential_bindings),'insert'));
CREATE POLICY exact_team_update ON public."inference_credential_bindings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CREDENTIAL') AND security.scope_row_permitted('inference_credential_bindings',to_jsonb(inference_credential_bindings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CREDENTIAL') AND security.scope_row_permitted('inference_credential_bindings',to_jsonb(inference_credential_bindings),'update'));
CREATE POLICY exact_team_delete ON public."inference_credential_bindings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CREDENTIAL') AND security.scope_row_permitted('inference_credential_bindings',to_jsonb(inference_credential_bindings),'delete'));
DROP POLICY exact_team ON public."inference_models";
CREATE POLICY exact_team_select ON public."inference_models" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MODEL') AND security.scope_row_permitted('inference_models',to_jsonb(inference_models),'select'));
CREATE POLICY exact_team_insert ON public."inference_models" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MODEL') AND security.scope_row_permitted('inference_models',to_jsonb(inference_models),'insert'));
CREATE POLICY exact_team_update ON public."inference_models" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MODEL') AND security.scope_row_permitted('inference_models',to_jsonb(inference_models),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MODEL') AND security.scope_row_permitted('inference_models',to_jsonb(inference_models),'update'));
CREATE POLICY exact_team_delete ON public."inference_models" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MODEL') AND security.scope_row_permitted('inference_models',to_jsonb(inference_models),'delete'));
DROP POLICY exact_team ON public."inference_routing_profiles";
CREATE POLICY exact_team_select ON public."inference_routing_profiles" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE') AND security.scope_row_permitted('inference_routing_profiles',to_jsonb(inference_routing_profiles),'select'));
CREATE POLICY exact_team_insert ON public."inference_routing_profiles" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE') AND security.scope_row_permitted('inference_routing_profiles',to_jsonb(inference_routing_profiles),'insert'));
CREATE POLICY exact_team_update ON public."inference_routing_profiles" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE') AND security.scope_row_permitted('inference_routing_profiles',to_jsonb(inference_routing_profiles),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE') AND security.scope_row_permitted('inference_routing_profiles',to_jsonb(inference_routing_profiles),'update'));
CREATE POLICY exact_team_delete ON public."inference_routing_profiles" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE') AND security.scope_row_permitted('inference_routing_profiles',to_jsonb(inference_routing_profiles),'delete'));
DROP POLICY exact_team ON public."inference_routing_profile_revisions";
CREATE POLICY exact_team_select ON public."inference_routing_profile_revisions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE_REVISION') AND security.scope_row_permitted('inference_routing_profile_revisions',to_jsonb(inference_routing_profile_revisions),'select'));
CREATE POLICY exact_team_insert ON public."inference_routing_profile_revisions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE_REVISION') AND security.scope_row_permitted('inference_routing_profile_revisions',to_jsonb(inference_routing_profile_revisions),'insert'));
CREATE POLICY exact_team_update ON public."inference_routing_profile_revisions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE_REVISION') AND security.scope_row_permitted('inference_routing_profile_revisions',to_jsonb(inference_routing_profile_revisions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE_REVISION') AND security.scope_row_permitted('inference_routing_profile_revisions',to_jsonb(inference_routing_profile_revisions),'update'));
CREATE POLICY exact_team_delete ON public."inference_routing_profile_revisions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PROFILE_REVISION') AND security.scope_row_permitted('inference_routing_profile_revisions',to_jsonb(inference_routing_profile_revisions),'delete'));
DROP POLICY exact_team ON public."agent_bindings";
CREATE POLICY exact_team_select ON public."agent_bindings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_bindings',to_jsonb(agent_bindings),'select'));
CREATE POLICY exact_team_insert ON public."agent_bindings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_bindings',to_jsonb(agent_bindings),'insert'));
CREATE POLICY exact_team_update ON public."agent_bindings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_bindings',to_jsonb(agent_bindings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_bindings',to_jsonb(agent_bindings),'update'));
CREATE POLICY exact_team_delete ON public."agent_bindings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_bindings',to_jsonb(agent_bindings),'delete'));
DROP POLICY exact_team ON public."runs";
CREATE POLICY exact_team_select ON public."runs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('runs',to_jsonb(runs),'select'));
CREATE POLICY exact_team_insert ON public."runs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('runs',to_jsonb(runs),'insert'));
CREATE POLICY exact_team_update ON public."runs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('runs',to_jsonb(runs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('runs',to_jsonb(runs),'update'));
CREATE POLICY exact_team_delete ON public."runs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('runs',to_jsonb(runs),'delete'));
DROP POLICY exact_team ON public."agent_cards";
CREATE POLICY exact_team_select ON public."agent_cards" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_cards',to_jsonb(agent_cards),'select'));
CREATE POLICY exact_team_insert ON public."agent_cards" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_cards',to_jsonb(agent_cards),'insert'));
CREATE POLICY exact_team_update ON public."agent_cards" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_cards',to_jsonb(agent_cards),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_cards',to_jsonb(agent_cards),'update'));
CREATE POLICY exact_team_delete ON public."agent_cards" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_cards',to_jsonb(agent_cards),'delete'));
DROP POLICY exact_team ON public."agent_app_connection_requests";
CREATE POLICY exact_team_select ON public."agent_app_connection_requests" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_app_connection_requests',to_jsonb(agent_app_connection_requests),'select'));
CREATE POLICY exact_team_insert ON public."agent_app_connection_requests" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_app_connection_requests',to_jsonb(agent_app_connection_requests),'insert'));
CREATE POLICY exact_team_update ON public."agent_app_connection_requests" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_app_connection_requests',to_jsonb(agent_app_connection_requests),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_app_connection_requests',to_jsonb(agent_app_connection_requests),'update'));
CREATE POLICY exact_team_delete ON public."agent_app_connection_requests" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_app_connection_requests',to_jsonb(agent_app_connection_requests),'delete'));
DROP POLICY exact_team ON public."agent_handoff_requests";
CREATE POLICY exact_team_select ON public."agent_handoff_requests" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_handoff_requests',to_jsonb(agent_handoff_requests),'select'));
CREATE POLICY exact_team_insert ON public."agent_handoff_requests" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_handoff_requests',to_jsonb(agent_handoff_requests),'insert'));
CREATE POLICY exact_team_update ON public."agent_handoff_requests" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_handoff_requests',to_jsonb(agent_handoff_requests),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_handoff_requests',to_jsonb(agent_handoff_requests),'update'));
CREATE POLICY exact_team_delete ON public."agent_handoff_requests" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_handoff_requests',to_jsonb(agent_handoff_requests),'delete'));
DROP POLICY exact_team ON public."run_checkpoints";
CREATE POLICY exact_team_select ON public."run_checkpoints" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoints',to_jsonb(run_checkpoints),'select'));
CREATE POLICY exact_team_insert ON public."run_checkpoints" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoints',to_jsonb(run_checkpoints),'insert'));
CREATE POLICY exact_team_update ON public."run_checkpoints" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoints',to_jsonb(run_checkpoints),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoints',to_jsonb(run_checkpoints),'update'));
CREATE POLICY exact_team_delete ON public."run_checkpoints" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_checkpoints',to_jsonb(run_checkpoints),'delete'));
DROP POLICY exact_team ON public."run_tool_effects";
CREATE POLICY exact_team_select ON public."run_tool_effects" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_tool_effects',to_jsonb(run_tool_effects),'select'));
CREATE POLICY exact_team_insert ON public."run_tool_effects" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_tool_effects',to_jsonb(run_tool_effects),'insert'));
CREATE POLICY exact_team_update ON public."run_tool_effects" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_tool_effects',to_jsonb(run_tool_effects),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_tool_effects',to_jsonb(run_tool_effects),'update'));
CREATE POLICY exact_team_delete ON public."run_tool_effects" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_tool_effects',to_jsonb(run_tool_effects),'delete'));
DROP POLICY exact_team ON public."run_document_sessions";
CREATE POLICY exact_team_select ON public."run_document_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_sessions',to_jsonb(run_document_sessions),'select'));
CREATE POLICY exact_team_insert ON public."run_document_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_sessions',to_jsonb(run_document_sessions),'insert'));
CREATE POLICY exact_team_update ON public."run_document_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_sessions',to_jsonb(run_document_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_sessions',to_jsonb(run_document_sessions),'update'));
CREATE POLICY exact_team_delete ON public."run_document_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_sessions',to_jsonb(run_document_sessions),'delete'));
DROP POLICY exact_team ON public."run_document_chunks";
CREATE POLICY exact_team_select ON public."run_document_chunks" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_chunks',to_jsonb(run_document_chunks),'select'));
CREATE POLICY exact_team_insert ON public."run_document_chunks" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_chunks',to_jsonb(run_document_chunks),'insert'));
CREATE POLICY exact_team_update ON public."run_document_chunks" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_chunks',to_jsonb(run_document_chunks),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_chunks',to_jsonb(run_document_chunks),'update'));
CREATE POLICY exact_team_delete ON public."run_document_chunks" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_document_chunks',to_jsonb(run_document_chunks),'delete'));
DROP POLICY exact_team ON public."run_thinking_chunks";
CREATE POLICY exact_team_select ON public."run_thinking_chunks" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thinking_chunks',to_jsonb(run_thinking_chunks),'select'));
CREATE POLICY exact_team_insert ON public."run_thinking_chunks" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thinking_chunks',to_jsonb(run_thinking_chunks),'insert'));
CREATE POLICY exact_team_update ON public."run_thinking_chunks" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thinking_chunks',to_jsonb(run_thinking_chunks),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thinking_chunks',to_jsonb(run_thinking_chunks),'update'));
CREATE POLICY exact_team_delete ON public."run_thinking_chunks" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thinking_chunks',to_jsonb(run_thinking_chunks),'delete'));
DROP POLICY exact_team ON public."run_thread_pending_messages";
CREATE POLICY exact_team_select ON public."run_thread_pending_messages" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thread_pending_messages',to_jsonb(run_thread_pending_messages),'select'));
CREATE POLICY exact_team_insert ON public."run_thread_pending_messages" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thread_pending_messages',to_jsonb(run_thread_pending_messages),'insert'));
CREATE POLICY exact_team_update ON public."run_thread_pending_messages" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thread_pending_messages',to_jsonb(run_thread_pending_messages),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thread_pending_messages',to_jsonb(run_thread_pending_messages),'update'));
CREATE POLICY exact_team_delete ON public."run_thread_pending_messages" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_thread_pending_messages',to_jsonb(run_thread_pending_messages),'delete'));
DROP POLICY exact_team ON public."agent_triggers";
CREATE POLICY exact_team_select ON public."agent_triggers" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_triggers',to_jsonb(agent_triggers),'select'));
CREATE POLICY exact_team_insert ON public."agent_triggers" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_triggers',to_jsonb(agent_triggers),'insert'));
CREATE POLICY exact_team_update ON public."agent_triggers" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_triggers',to_jsonb(agent_triggers),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_triggers',to_jsonb(agent_triggers),'update'));
CREATE POLICY exact_team_delete ON public."agent_triggers" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_triggers',to_jsonb(agent_triggers),'delete'));
DROP POLICY exact_team ON public."agent_trigger_deliveries";
CREATE POLICY exact_team_select ON public."agent_trigger_deliveries" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_deliveries',to_jsonb(agent_trigger_deliveries),'select'));
CREATE POLICY exact_team_insert ON public."agent_trigger_deliveries" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_deliveries',to_jsonb(agent_trigger_deliveries),'insert'));
CREATE POLICY exact_team_update ON public."agent_trigger_deliveries" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_deliveries',to_jsonb(agent_trigger_deliveries),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_deliveries',to_jsonb(agent_trigger_deliveries),'update'));
CREATE POLICY exact_team_delete ON public."agent_trigger_deliveries" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_deliveries',to_jsonb(agent_trigger_deliveries),'delete'));
DROP POLICY exact_team ON public."agent_trigger_subject_threads";
CREATE POLICY exact_team_select ON public."agent_trigger_subject_threads" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_subject_threads',to_jsonb(agent_trigger_subject_threads),'select'));
CREATE POLICY exact_team_insert ON public."agent_trigger_subject_threads" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_subject_threads',to_jsonb(agent_trigger_subject_threads),'insert'));
CREATE POLICY exact_team_update ON public."agent_trigger_subject_threads" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_subject_threads',to_jsonb(agent_trigger_subject_threads),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_subject_threads',to_jsonb(agent_trigger_subject_threads),'update'));
CREATE POLICY exact_team_delete ON public."agent_trigger_subject_threads" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_trigger_subject_threads',to_jsonb(agent_trigger_subject_threads),'delete'));
DROP POLICY exact_team ON public."agent_ticket_work";
CREATE POLICY exact_team_select ON public."agent_ticket_work" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_ticket_work',to_jsonb(agent_ticket_work),'select'));
CREATE POLICY exact_team_insert ON public."agent_ticket_work" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_ticket_work',to_jsonb(agent_ticket_work),'insert'));
CREATE POLICY exact_team_update ON public."agent_ticket_work" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_ticket_work',to_jsonb(agent_ticket_work),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_ticket_work',to_jsonb(agent_ticket_work),'update'));
CREATE POLICY exact_team_delete ON public."agent_ticket_work" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_ticket_work',to_jsonb(agent_ticket_work),'delete'));
DROP POLICY exact_team ON public."agent_reminders";
CREATE POLICY exact_team_select ON public."agent_reminders" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_reminders',to_jsonb(agent_reminders),'select'));
CREATE POLICY exact_team_insert ON public."agent_reminders" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_reminders',to_jsonb(agent_reminders),'insert'));
CREATE POLICY exact_team_update ON public."agent_reminders" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_reminders',to_jsonb(agent_reminders),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_reminders',to_jsonb(agent_reminders),'update'));
CREATE POLICY exact_team_delete ON public."agent_reminders" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_reminders',to_jsonb(agent_reminders),'delete'));
DROP POLICY exact_team ON public."plans";
CREATE POLICY exact_team_select ON public."plans" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plans',to_jsonb(plans),'select'));
CREATE POLICY exact_team_insert ON public."plans" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plans',to_jsonb(plans),'insert'));
CREATE POLICY exact_team_update ON public."plans" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plans',to_jsonb(plans),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plans',to_jsonb(plans),'update'));
CREATE POLICY exact_team_delete ON public."plans" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plans',to_jsonb(plans),'delete'));
DROP POLICY exact_team ON public."agent_todo_templates";
CREATE POLICY exact_team_select ON public."agent_todo_templates" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_templates',to_jsonb(agent_todo_templates),'select'));
CREATE POLICY exact_team_insert ON public."agent_todo_templates" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_templates',to_jsonb(agent_todo_templates),'insert'));
CREATE POLICY exact_team_update ON public."agent_todo_templates" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_templates',to_jsonb(agent_todo_templates),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_templates',to_jsonb(agent_todo_templates),'update'));
CREATE POLICY exact_team_delete ON public."agent_todo_templates" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_templates',to_jsonb(agent_todo_templates),'delete'));
DROP POLICY exact_team ON public."agent_todos";
CREATE POLICY exact_team_select ON public."agent_todos" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todos',to_jsonb(agent_todos),'select'));
CREATE POLICY exact_team_insert ON public."agent_todos" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todos',to_jsonb(agent_todos),'insert'));
CREATE POLICY exact_team_update ON public."agent_todos" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todos',to_jsonb(agent_todos),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todos',to_jsonb(agent_todos),'update'));
CREATE POLICY exact_team_delete ON public."agent_todos" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todos',to_jsonb(agent_todos),'delete'));
DROP POLICY exact_team ON public."agent_todo_steps";
CREATE POLICY exact_team_select ON public."agent_todo_steps" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_steps',to_jsonb(agent_todo_steps),'select'));
CREATE POLICY exact_team_insert ON public."agent_todo_steps" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_steps',to_jsonb(agent_todo_steps),'insert'));
CREATE POLICY exact_team_update ON public."agent_todo_steps" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_steps',to_jsonb(agent_todo_steps),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_steps',to_jsonb(agent_todo_steps),'update'));
CREATE POLICY exact_team_delete ON public."agent_todo_steps" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_todo_steps',to_jsonb(agent_todo_steps),'delete'));
DROP POLICY exact_team ON public."plan_steps";
CREATE POLICY exact_team_select ON public."plan_steps" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plan_steps',to_jsonb(plan_steps),'select'));
CREATE POLICY exact_team_insert ON public."plan_steps" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plan_steps',to_jsonb(plan_steps),'insert'));
CREATE POLICY exact_team_update ON public."plan_steps" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plan_steps',to_jsonb(plan_steps),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plan_steps',to_jsonb(plan_steps),'update'));
CREATE POLICY exact_team_delete ON public."plan_steps" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('plan_steps',to_jsonb(plan_steps),'delete'));
DROP POLICY exact_team ON public."agent_mailbox_messages";
CREATE POLICY exact_team_select ON public."agent_mailbox_messages" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailbox_messages',to_jsonb(agent_mailbox_messages),'select'));
CREATE POLICY exact_team_insert ON public."agent_mailbox_messages" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailbox_messages',to_jsonb(agent_mailbox_messages),'insert'));
CREATE POLICY exact_team_update ON public."agent_mailbox_messages" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailbox_messages',to_jsonb(agent_mailbox_messages),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailbox_messages',to_jsonb(agent_mailbox_messages),'update'));
CREATE POLICY exact_team_delete ON public."agent_mailbox_messages" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailbox_messages',to_jsonb(agent_mailbox_messages),'delete'));
DROP POLICY exact_team ON public."workflow_templates";
CREATE POLICY exact_team_select ON public."workflow_templates" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_templates',to_jsonb(workflow_templates),'select'));
CREATE POLICY exact_team_insert ON public."workflow_templates" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_templates',to_jsonb(workflow_templates),'insert'));
CREATE POLICY exact_team_update ON public."workflow_templates" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_templates',to_jsonb(workflow_templates),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_templates',to_jsonb(workflow_templates),'update'));
CREATE POLICY exact_team_delete ON public."workflow_templates" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_templates',to_jsonb(workflow_templates),'delete'));
DROP POLICY exact_team ON public."workflow_installations";
CREATE POLICY exact_team_select ON public."workflow_installations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_installations',to_jsonb(workflow_installations),'select'));
CREATE POLICY exact_team_insert ON public."workflow_installations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_installations',to_jsonb(workflow_installations),'insert'));
CREATE POLICY exact_team_update ON public."workflow_installations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_installations',to_jsonb(workflow_installations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_installations',to_jsonb(workflow_installations),'update'));
CREATE POLICY exact_team_delete ON public."workflow_installations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_installations',to_jsonb(workflow_installations),'delete'));
DROP POLICY exact_team ON public."workflow_state_entries";
CREATE POLICY exact_team_select ON public."workflow_state_entries" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_state_entries',to_jsonb(workflow_state_entries),'select'));
CREATE POLICY exact_team_insert ON public."workflow_state_entries" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_state_entries',to_jsonb(workflow_state_entries),'insert'));
CREATE POLICY exact_team_update ON public."workflow_state_entries" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_state_entries',to_jsonb(workflow_state_entries),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_state_entries',to_jsonb(workflow_state_entries),'update'));
CREATE POLICY exact_team_delete ON public."workflow_state_entries" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_state_entries',to_jsonb(workflow_state_entries),'delete'));
DROP POLICY exact_team ON public."workflow_runs";
CREATE POLICY exact_team_select ON public."workflow_runs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_runs',to_jsonb(workflow_runs),'select'));
CREATE POLICY exact_team_insert ON public."workflow_runs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_runs',to_jsonb(workflow_runs),'insert'));
CREATE POLICY exact_team_update ON public."workflow_runs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_runs',to_jsonb(workflow_runs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_runs',to_jsonb(workflow_runs),'update'));
CREATE POLICY exact_team_delete ON public."workflow_runs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_runs',to_jsonb(workflow_runs),'delete'));
DROP POLICY exact_team ON public."workflow_step_runs";
CREATE POLICY exact_team_select ON public."workflow_step_runs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_step_runs',to_jsonb(workflow_step_runs),'select'));
CREATE POLICY exact_team_insert ON public."workflow_step_runs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_step_runs',to_jsonb(workflow_step_runs),'insert'));
CREATE POLICY exact_team_update ON public."workflow_step_runs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_step_runs',to_jsonb(workflow_step_runs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_step_runs',to_jsonb(workflow_step_runs),'update'));
CREATE POLICY exact_team_delete ON public."workflow_step_runs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('workflow_step_runs',to_jsonb(workflow_step_runs),'delete'));
DROP POLICY exact_team ON public."execution_environment_templates";
CREATE POLICY exact_team_select ON public."execution_environment_templates" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_templates',to_jsonb(execution_environment_templates),'select'));
CREATE POLICY exact_team_insert ON public."execution_environment_templates" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_templates',to_jsonb(execution_environment_templates),'insert'));
CREATE POLICY exact_team_update ON public."execution_environment_templates" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_templates',to_jsonb(execution_environment_templates),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_templates',to_jsonb(execution_environment_templates),'update'));
CREATE POLICY exact_team_delete ON public."execution_environment_templates" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_templates',to_jsonb(execution_environment_templates),'delete'));
DROP POLICY exact_team ON public."execution_environment_instances";
CREATE POLICY exact_team_select ON public."execution_environment_instances" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_instances',to_jsonb(execution_environment_instances),'select'));
CREATE POLICY exact_team_insert ON public."execution_environment_instances" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_instances',to_jsonb(execution_environment_instances),'insert'));
CREATE POLICY exact_team_update ON public."execution_environment_instances" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_instances',to_jsonb(execution_environment_instances),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_instances',to_jsonb(execution_environment_instances),'update'));
CREATE POLICY exact_team_delete ON public."execution_environment_instances" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_environment_instances',to_jsonb(execution_environment_instances),'delete'));
DROP POLICY exact_team ON public."execution_leases";
CREATE POLICY exact_team_select ON public."execution_leases" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_leases',to_jsonb(execution_leases),'select'));
CREATE POLICY exact_team_insert ON public."execution_leases" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_leases',to_jsonb(execution_leases),'insert'));
CREATE POLICY exact_team_update ON public."execution_leases" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_leases',to_jsonb(execution_leases),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_leases',to_jsonb(execution_leases),'update'));
CREATE POLICY exact_team_delete ON public."execution_leases" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_leases',to_jsonb(execution_leases),'delete'));
DROP POLICY exact_team ON public."execution_usage_ledger";
CREATE POLICY exact_team_select ON public."execution_usage_ledger" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_usage_ledger',to_jsonb(execution_usage_ledger),'select'));
CREATE POLICY exact_team_insert ON public."execution_usage_ledger" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_usage_ledger',to_jsonb(execution_usage_ledger),'insert'));
CREATE POLICY exact_team_update ON public."execution_usage_ledger" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_usage_ledger',to_jsonb(execution_usage_ledger),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_usage_ledger',to_jsonb(execution_usage_ledger),'update'));
CREATE POLICY exact_team_delete ON public."execution_usage_ledger" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('execution_usage_ledger',to_jsonb(execution_usage_ledger),'delete'));
DROP POLICY exact_team ON public."resource_locks";
CREATE POLICY exact_team_select ON public."resource_locks" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('resource_locks',to_jsonb(resource_locks),'select'));
CREATE POLICY exact_team_insert ON public."resource_locks" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('resource_locks',to_jsonb(resource_locks),'insert'));
CREATE POLICY exact_team_update ON public."resource_locks" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('resource_locks',to_jsonb(resource_locks),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('resource_locks',to_jsonb(resource_locks),'update'));
CREATE POLICY exact_team_delete ON public."resource_locks" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('resource_locks',to_jsonb(resource_locks),'delete'));
DROP POLICY exact_team ON public."tool_registry_entries";
CREATE POLICY exact_team_select ON public."tool_registry_entries" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_TOOL') AND security.scope_row_permitted('tool_registry_entries',to_jsonb(tool_registry_entries),'select'));
CREATE POLICY exact_team_insert ON public."tool_registry_entries" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_TOOL') AND security.scope_row_permitted('tool_registry_entries',to_jsonb(tool_registry_entries),'insert'));
CREATE POLICY exact_team_update ON public."tool_registry_entries" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_TOOL') AND security.scope_row_permitted('tool_registry_entries',to_jsonb(tool_registry_entries),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_TOOL') AND security.scope_row_permitted('tool_registry_entries',to_jsonb(tool_registry_entries),'update'));
CREATE POLICY exact_team_delete ON public."tool_registry_entries" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_TOOL') AND security.scope_row_permitted('tool_registry_entries',to_jsonb(tool_registry_entries),'delete'));
DROP POLICY exact_team ON public."mcp_catalog_entries";
CREATE POLICY exact_team_select ON public."mcp_catalog_entries" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_ENTRY') AND security.scope_row_permitted('mcp_catalog_entries',to_jsonb(mcp_catalog_entries),'select'));
CREATE POLICY exact_team_insert ON public."mcp_catalog_entries" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_ENTRY') AND security.scope_row_permitted('mcp_catalog_entries',to_jsonb(mcp_catalog_entries),'insert'));
CREATE POLICY exact_team_update ON public."mcp_catalog_entries" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_ENTRY') AND security.scope_row_permitted('mcp_catalog_entries',to_jsonb(mcp_catalog_entries),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_ENTRY') AND security.scope_row_permitted('mcp_catalog_entries',to_jsonb(mcp_catalog_entries),'update'));
CREATE POLICY exact_team_delete ON public."mcp_catalog_entries" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_ENTRY') AND security.scope_row_permitted('mcp_catalog_entries',to_jsonb(mcp_catalog_entries),'delete'));
DROP POLICY exact_team ON public."mcp_server_health";
CREATE POLICY exact_team_select ON public."mcp_server_health" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_HEALTH') AND security.scope_row_permitted('mcp_server_health',to_jsonb(mcp_server_health),'select'));
CREATE POLICY exact_team_insert ON public."mcp_server_health" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_HEALTH') AND security.scope_row_permitted('mcp_server_health',to_jsonb(mcp_server_health),'insert'));
CREATE POLICY exact_team_update ON public."mcp_server_health" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_HEALTH') AND security.scope_row_permitted('mcp_server_health',to_jsonb(mcp_server_health),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_HEALTH') AND security.scope_row_permitted('mcp_server_health',to_jsonb(mcp_server_health),'update'));
CREATE POLICY exact_team_delete ON public."mcp_server_health" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CATALOG_HEALTH') AND security.scope_row_permitted('mcp_server_health',to_jsonb(mcp_server_health),'delete'));
DROP POLICY exact_team ON public."mcp_server_instances";
CREATE POLICY exact_team_select ON public."mcp_server_instances" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_instances',to_jsonb(mcp_server_instances),'select'));
CREATE POLICY exact_team_insert ON public."mcp_server_instances" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_instances',to_jsonb(mcp_server_instances),'insert'));
CREATE POLICY exact_team_update ON public."mcp_server_instances" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_instances',to_jsonb(mcp_server_instances),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_instances',to_jsonb(mcp_server_instances),'update'));
CREATE POLICY exact_team_delete ON public."mcp_server_instances" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_instances',to_jsonb(mcp_server_instances),'delete'));
DROP POLICY exact_team ON public."mcp_server_credential_overrides";
CREATE POLICY exact_team_select ON public."mcp_server_credential_overrides" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_credential_overrides',to_jsonb(mcp_server_credential_overrides),'select'));
CREATE POLICY exact_team_insert ON public."mcp_server_credential_overrides" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_credential_overrides',to_jsonb(mcp_server_credential_overrides),'insert'));
CREATE POLICY exact_team_update ON public."mcp_server_credential_overrides" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_credential_overrides',to_jsonb(mcp_server_credential_overrides),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_credential_overrides',to_jsonb(mcp_server_credential_overrides),'update'));
CREATE POLICY exact_team_delete ON public."mcp_server_credential_overrides" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_server_credential_overrides',to_jsonb(mcp_server_credential_overrides),'delete'));
DROP POLICY exact_team ON public."tool_bundles";
CREATE POLICY exact_team_select ON public."tool_bundles" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_bundles',to_jsonb(tool_bundles),'select'));
CREATE POLICY exact_team_insert ON public."tool_bundles" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_bundles',to_jsonb(tool_bundles),'insert'));
CREATE POLICY exact_team_update ON public."tool_bundles" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_bundles',to_jsonb(tool_bundles),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_bundles',to_jsonb(tool_bundles),'update'));
CREATE POLICY exact_team_delete ON public."tool_bundles" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_bundles',to_jsonb(tool_bundles),'delete'));
DROP POLICY exact_team ON public."tool_grants";
CREATE POLICY exact_team_select ON public."tool_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_grants',to_jsonb(tool_grants),'select'));
CREATE POLICY exact_team_insert ON public."tool_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_grants',to_jsonb(tool_grants),'insert'));
CREATE POLICY exact_team_update ON public."tool_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_grants',to_jsonb(tool_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_grants',to_jsonb(tool_grants),'update'));
CREATE POLICY exact_team_delete ON public."tool_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_grants',to_jsonb(tool_grants),'delete'));
DROP POLICY exact_team ON public."temporary_context_sessions";
CREATE POLICY exact_team_select ON public."temporary_context_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('temporary_context_sessions',to_jsonb(temporary_context_sessions),'select'));
CREATE POLICY exact_team_insert ON public."temporary_context_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('temporary_context_sessions',to_jsonb(temporary_context_sessions),'insert'));
CREATE POLICY exact_team_update ON public."temporary_context_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('temporary_context_sessions',to_jsonb(temporary_context_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('temporary_context_sessions',to_jsonb(temporary_context_sessions),'update'));
CREATE POLICY exact_team_delete ON public."temporary_context_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('temporary_context_sessions',to_jsonb(temporary_context_sessions),'delete'));
DROP POLICY exact_team ON public."tasks";
CREATE POLICY exact_team_select ON public."tasks" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tasks',to_jsonb(tasks),'select'));
CREATE POLICY exact_team_insert ON public."tasks" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tasks',to_jsonb(tasks),'insert'));
CREATE POLICY exact_team_update ON public."tasks" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tasks',to_jsonb(tasks),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tasks',to_jsonb(tasks),'update'));
CREATE POLICY exact_team_delete ON public."tasks" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tasks',to_jsonb(tasks),'delete'));
DROP POLICY exact_team ON public."task_embeddings";
CREATE POLICY exact_team_select ON public."task_embeddings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_embeddings',to_jsonb(task_embeddings),'select'));
CREATE POLICY exact_team_insert ON public."task_embeddings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_embeddings',to_jsonb(task_embeddings),'insert'));
CREATE POLICY exact_team_update ON public."task_embeddings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_embeddings',to_jsonb(task_embeddings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_embeddings',to_jsonb(task_embeddings),'update'));
CREATE POLICY exact_team_delete ON public."task_embeddings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_embeddings',to_jsonb(task_embeddings),'delete'));
DROP POLICY exact_team ON public."task_checklists";
CREATE POLICY exact_team_select ON public."task_checklists" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklists',to_jsonb(task_checklists),'select'));
CREATE POLICY exact_team_insert ON public."task_checklists" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklists',to_jsonb(task_checklists),'insert'));
CREATE POLICY exact_team_update ON public."task_checklists" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklists',to_jsonb(task_checklists),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklists',to_jsonb(task_checklists),'update'));
CREATE POLICY exact_team_delete ON public."task_checklists" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklists',to_jsonb(task_checklists),'delete'));
DROP POLICY exact_team ON public."task_checklist_steps";
CREATE POLICY exact_team_select ON public."task_checklist_steps" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklist_steps',to_jsonb(task_checklist_steps),'select'));
CREATE POLICY exact_team_insert ON public."task_checklist_steps" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklist_steps',to_jsonb(task_checklist_steps),'insert'));
CREATE POLICY exact_team_update ON public."task_checklist_steps" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklist_steps',to_jsonb(task_checklist_steps),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklist_steps',to_jsonb(task_checklist_steps),'update'));
CREATE POLICY exact_team_delete ON public."task_checklist_steps" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_checklist_steps',to_jsonb(task_checklist_steps),'delete'));
DROP POLICY exact_team ON public."task_events";
CREATE POLICY exact_team_select ON public."task_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_events',to_jsonb(task_events),'select'));
CREATE POLICY exact_team_insert ON public."task_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_events',to_jsonb(task_events),'insert'));
CREATE POLICY exact_team_update ON public."task_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_events',to_jsonb(task_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_events',to_jsonb(task_events),'update'));
CREATE POLICY exact_team_delete ON public."task_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_events',to_jsonb(task_events),'delete'));
DROP POLICY exact_team ON public."tool_calls";
CREATE POLICY exact_team_select ON public."tool_calls" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_calls',to_jsonb(tool_calls),'select'));
CREATE POLICY exact_team_insert ON public."tool_calls" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_calls',to_jsonb(tool_calls),'insert'));
CREATE POLICY exact_team_update ON public."tool_calls" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_calls',to_jsonb(tool_calls),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_calls',to_jsonb(tool_calls),'update'));
CREATE POLICY exact_team_delete ON public."tool_calls" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('tool_calls',to_jsonb(tool_calls),'delete'));
DROP POLICY exact_team ON public."queue_jobs";
CREATE POLICY exact_team_select ON public."queue_jobs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CONTENT_JOB') AND security.scope_row_permitted('queue_jobs',to_jsonb(queue_jobs),'select'));
CREATE POLICY exact_team_insert ON public."queue_jobs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CONTENT_JOB') AND security.scope_row_permitted('queue_jobs',to_jsonb(queue_jobs),'insert'));
CREATE POLICY exact_team_update ON public."queue_jobs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CONTENT_JOB') AND security.scope_row_permitted('queue_jobs',to_jsonb(queue_jobs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CONTENT_JOB') AND security.scope_row_permitted('queue_jobs',to_jsonb(queue_jobs),'update'));
CREATE POLICY exact_team_delete ON public."queue_jobs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CONTENT_JOB') AND security.scope_row_permitted('queue_jobs',to_jsonb(queue_jobs),'delete'));
DROP POLICY exact_team ON public."executors";
CREATE POLICY exact_team_select ON public."executors" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executors',to_jsonb(executors),'select'));
CREATE POLICY exact_team_insert ON public."executors" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executors',to_jsonb(executors),'insert'));
CREATE POLICY exact_team_update ON public."executors" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executors',to_jsonb(executors),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executors',to_jsonb(executors),'update'));
CREATE POLICY exact_team_delete ON public."executors" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executors',to_jsonb(executors),'delete'));
DROP POLICY exact_team ON public."executor_team_access";
CREATE POLICY exact_team_select ON public."executor_team_access" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_team_access',to_jsonb(executor_team_access),'select'));
CREATE POLICY exact_team_insert ON public."executor_team_access" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_team_access',to_jsonb(executor_team_access),'insert'));
CREATE POLICY exact_team_update ON public."executor_team_access" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_team_access',to_jsonb(executor_team_access),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_team_access',to_jsonb(executor_team_access),'update'));
CREATE POLICY exact_team_delete ON public."executor_team_access" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_team_access',to_jsonb(executor_team_access),'delete'));
DROP POLICY exact_team ON public."executor_project_access";
CREATE POLICY exact_team_select ON public."executor_project_access" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_project_access',to_jsonb(executor_project_access),'select'));
CREATE POLICY exact_team_insert ON public."executor_project_access" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_project_access',to_jsonb(executor_project_access),'insert'));
CREATE POLICY exact_team_update ON public."executor_project_access" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_project_access',to_jsonb(executor_project_access),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_project_access',to_jsonb(executor_project_access),'update'));
CREATE POLICY exact_team_delete ON public."executor_project_access" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_project_access',to_jsonb(executor_project_access),'delete'));
DROP POLICY exact_team ON public."executor_host_sessions";
CREATE POLICY exact_team_select ON public."executor_host_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_sessions',to_jsonb(executor_host_sessions),'select'));
CREATE POLICY exact_team_insert ON public."executor_host_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_sessions',to_jsonb(executor_host_sessions),'insert'));
CREATE POLICY exact_team_update ON public."executor_host_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_sessions',to_jsonb(executor_host_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_sessions',to_jsonb(executor_host_sessions),'update'));
CREATE POLICY exact_team_delete ON public."executor_host_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_sessions',to_jsonb(executor_host_sessions),'delete'));
DROP POLICY exact_team ON public."executor_host_session_shares";
CREATE POLICY exact_team_select ON public."executor_host_session_shares" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_session_shares',to_jsonb(executor_host_session_shares),'select'));
CREATE POLICY exact_team_insert ON public."executor_host_session_shares" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_session_shares',to_jsonb(executor_host_session_shares),'insert'));
CREATE POLICY exact_team_update ON public."executor_host_session_shares" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_session_shares',to_jsonb(executor_host_session_shares),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_session_shares',to_jsonb(executor_host_session_shares),'update'));
CREATE POLICY exact_team_delete ON public."executor_host_session_shares" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_host_session_shares',to_jsonb(executor_host_session_shares),'delete'));
DROP POLICY exact_team ON public."executor_pairing_codes";
CREATE POLICY exact_team_select ON public."executor_pairing_codes" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_pairing_codes',to_jsonb(executor_pairing_codes),'select'));
CREATE POLICY exact_team_insert ON public."executor_pairing_codes" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_pairing_codes',to_jsonb(executor_pairing_codes),'insert'));
CREATE POLICY exact_team_update ON public."executor_pairing_codes" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_pairing_codes',to_jsonb(executor_pairing_codes),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_pairing_codes',to_jsonb(executor_pairing_codes),'update'));
CREATE POLICY exact_team_delete ON public."executor_pairing_codes" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_pairing_codes',to_jsonb(executor_pairing_codes),'delete'));
DROP POLICY exact_team ON public."executor_enrollments";
CREATE POLICY exact_team_select ON public."executor_enrollments" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_enrollments',to_jsonb(executor_enrollments),'select'));
CREATE POLICY exact_team_insert ON public."executor_enrollments" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_enrollments',to_jsonb(executor_enrollments),'insert'));
CREATE POLICY exact_team_update ON public."executor_enrollments" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_enrollments',to_jsonb(executor_enrollments),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_enrollments',to_jsonb(executor_enrollments),'update'));
CREATE POLICY exact_team_delete ON public."executor_enrollments" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_enrollments',to_jsonb(executor_enrollments),'delete'));
DROP POLICY exact_team ON public."executor_capability_revisions";
CREATE POLICY exact_team_select ON public."executor_capability_revisions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_capability_revisions',to_jsonb(executor_capability_revisions),'select'));
CREATE POLICY exact_team_insert ON public."executor_capability_revisions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_capability_revisions',to_jsonb(executor_capability_revisions),'insert'));
CREATE POLICY exact_team_update ON public."executor_capability_revisions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_capability_revisions',to_jsonb(executor_capability_revisions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_capability_revisions',to_jsonb(executor_capability_revisions),'update'));
CREATE POLICY exact_team_delete ON public."executor_capability_revisions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_capability_revisions',to_jsonb(executor_capability_revisions),'delete'));
DROP POLICY exact_team ON public."executor_private_assignments";
CREATE POLICY exact_team_select ON public."executor_private_assignments" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_private_assignments',to_jsonb(executor_private_assignments),'select'));
CREATE POLICY exact_team_insert ON public."executor_private_assignments" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_private_assignments',to_jsonb(executor_private_assignments),'insert'));
CREATE POLICY exact_team_update ON public."executor_private_assignments" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_private_assignments',to_jsonb(executor_private_assignments),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_private_assignments',to_jsonb(executor_private_assignments),'update'));
CREATE POLICY exact_team_delete ON public."executor_private_assignments" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_private_assignments',to_jsonb(executor_private_assignments),'delete'));
DROP POLICY exact_team ON public."executor_agent_operation_grants";
CREATE POLICY exact_team_select ON public."executor_agent_operation_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_agent_operation_grants',to_jsonb(executor_agent_operation_grants),'select'));
CREATE POLICY exact_team_insert ON public."executor_agent_operation_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_agent_operation_grants',to_jsonb(executor_agent_operation_grants),'insert'));
CREATE POLICY exact_team_update ON public."executor_agent_operation_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_agent_operation_grants',to_jsonb(executor_agent_operation_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_agent_operation_grants',to_jsonb(executor_agent_operation_grants),'update'));
CREATE POLICY exact_team_delete ON public."executor_agent_operation_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_agent_operation_grants',to_jsonb(executor_agent_operation_grants),'delete'));
DROP POLICY exact_team ON public."executor_sessions";
CREATE POLICY exact_team_select ON public."executor_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_sessions',to_jsonb(executor_sessions),'select'));
CREATE POLICY exact_team_insert ON public."executor_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_sessions',to_jsonb(executor_sessions),'insert'));
CREATE POLICY exact_team_update ON public."executor_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_sessions',to_jsonb(executor_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_sessions',to_jsonb(executor_sessions),'update'));
CREATE POLICY exact_team_delete ON public."executor_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_sessions',to_jsonb(executor_sessions),'delete'));
DROP POLICY exact_team ON public."executor_bindings";
CREATE POLICY exact_team_select ON public."executor_bindings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_bindings',to_jsonb(executor_bindings),'select'));
CREATE POLICY exact_team_insert ON public."executor_bindings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_bindings',to_jsonb(executor_bindings),'insert'));
CREATE POLICY exact_team_update ON public."executor_bindings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_bindings',to_jsonb(executor_bindings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_bindings',to_jsonb(executor_bindings),'update'));
CREATE POLICY exact_team_delete ON public."executor_bindings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_bindings',to_jsonb(executor_bindings),'delete'));
DROP POLICY exact_team ON public."executor_conversation_leases";
CREATE POLICY exact_team_select ON public."executor_conversation_leases" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_conversation_leases',to_jsonb(executor_conversation_leases),'select'));
CREATE POLICY exact_team_insert ON public."executor_conversation_leases" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_conversation_leases',to_jsonb(executor_conversation_leases),'insert'));
CREATE POLICY exact_team_update ON public."executor_conversation_leases" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_conversation_leases',to_jsonb(executor_conversation_leases),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_conversation_leases',to_jsonb(executor_conversation_leases),'update'));
CREATE POLICY exact_team_delete ON public."executor_conversation_leases" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_conversation_leases',to_jsonb(executor_conversation_leases),'delete'));
DROP POLICY exact_team ON public."executor_coding_session_close_requests";
CREATE POLICY exact_team_select ON public."executor_coding_session_close_requests" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_coding_session_close_requests',to_jsonb(executor_coding_session_close_requests),'select'));
CREATE POLICY exact_team_insert ON public."executor_coding_session_close_requests" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_coding_session_close_requests',to_jsonb(executor_coding_session_close_requests),'insert'));
CREATE POLICY exact_team_update ON public."executor_coding_session_close_requests" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_coding_session_close_requests',to_jsonb(executor_coding_session_close_requests),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_coding_session_close_requests',to_jsonb(executor_coding_session_close_requests),'update'));
CREATE POLICY exact_team_delete ON public."executor_coding_session_close_requests" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_coding_session_close_requests',to_jsonb(executor_coding_session_close_requests),'delete'));
DROP POLICY exact_team ON public."executor_availability_candidates";
CREATE POLICY exact_team_select ON public."executor_availability_candidates" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_availability_candidates',to_jsonb(executor_availability_candidates),'select'));
CREATE POLICY exact_team_insert ON public."executor_availability_candidates" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_availability_candidates',to_jsonb(executor_availability_candidates),'insert'));
CREATE POLICY exact_team_update ON public."executor_availability_candidates" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_availability_candidates',to_jsonb(executor_availability_candidates),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_availability_candidates',to_jsonb(executor_availability_candidates),'update'));
CREATE POLICY exact_team_delete ON public."executor_availability_candidates" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_availability_candidates',to_jsonb(executor_availability_candidates),'delete'));
DROP POLICY exact_team ON public."executor_standing_policies";
CREATE POLICY exact_team_select ON public."executor_standing_policies" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policies',to_jsonb(executor_standing_policies),'select'));
CREATE POLICY exact_team_insert ON public."executor_standing_policies" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policies',to_jsonb(executor_standing_policies),'insert'));
CREATE POLICY exact_team_update ON public."executor_standing_policies" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policies',to_jsonb(executor_standing_policies),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policies',to_jsonb(executor_standing_policies),'update'));
CREATE POLICY exact_team_delete ON public."executor_standing_policies" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policies',to_jsonb(executor_standing_policies),'delete'));
DROP POLICY exact_team ON public."executor_standing_policy_executors";
CREATE POLICY exact_team_select ON public."executor_standing_policy_executors" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_executors',to_jsonb(executor_standing_policy_executors),'select'));
CREATE POLICY exact_team_insert ON public."executor_standing_policy_executors" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_executors',to_jsonb(executor_standing_policy_executors),'insert'));
CREATE POLICY exact_team_update ON public."executor_standing_policy_executors" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_executors',to_jsonb(executor_standing_policy_executors),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_executors',to_jsonb(executor_standing_policy_executors),'update'));
CREATE POLICY exact_team_delete ON public."executor_standing_policy_executors" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_executors',to_jsonb(executor_standing_policy_executors),'delete'));
DROP POLICY exact_team ON public."executor_standing_policy_daily_spend";
CREATE POLICY exact_team_select ON public."executor_standing_policy_daily_spend" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_daily_spend',to_jsonb(executor_standing_policy_daily_spend),'select'));
CREATE POLICY exact_team_insert ON public."executor_standing_policy_daily_spend" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_daily_spend',to_jsonb(executor_standing_policy_daily_spend),'insert'));
CREATE POLICY exact_team_update ON public."executor_standing_policy_daily_spend" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_daily_spend',to_jsonb(executor_standing_policy_daily_spend),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_daily_spend',to_jsonb(executor_standing_policy_daily_spend),'update'));
CREATE POLICY exact_team_delete ON public."executor_standing_policy_daily_spend" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_standing_policy_daily_spend',to_jsonb(executor_standing_policy_daily_spend),'delete'));
DROP POLICY exact_team ON public."executor_commands";
CREATE POLICY exact_team_select ON public."executor_commands" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_commands',to_jsonb(executor_commands),'select'));
CREATE POLICY exact_team_insert ON public."executor_commands" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_commands',to_jsonb(executor_commands),'insert'));
CREATE POLICY exact_team_update ON public."executor_commands" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_commands',to_jsonb(executor_commands),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_commands',to_jsonb(executor_commands),'update'));
CREATE POLICY exact_team_delete ON public."executor_commands" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_commands',to_jsonb(executor_commands),'delete'));
DROP POLICY exact_team ON public."executor_continuations";
CREATE POLICY exact_team_select ON public."executor_continuations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_continuations',to_jsonb(executor_continuations),'select'));
CREATE POLICY exact_team_insert ON public."executor_continuations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_continuations',to_jsonb(executor_continuations),'insert'));
CREATE POLICY exact_team_update ON public."executor_continuations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_continuations',to_jsonb(executor_continuations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_continuations',to_jsonb(executor_continuations),'update'));
CREATE POLICY exact_team_delete ON public."executor_continuations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_continuations',to_jsonb(executor_continuations),'delete'));
DROP POLICY exact_team ON public."executor_daemon_challenges";
CREATE POLICY exact_team_select ON public."executor_daemon_challenges" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_daemon_challenges',to_jsonb(executor_daemon_challenges),'select'));
CREATE POLICY exact_team_insert ON public."executor_daemon_challenges" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_daemon_challenges',to_jsonb(executor_daemon_challenges),'insert'));
CREATE POLICY exact_team_update ON public."executor_daemon_challenges" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_daemon_challenges',to_jsonb(executor_daemon_challenges),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_daemon_challenges',to_jsonb(executor_daemon_challenges),'update'));
CREATE POLICY exact_team_delete ON public."executor_daemon_challenges" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('executor_daemon_challenges',to_jsonb(executor_daemon_challenges),'delete'));
DROP POLICY exact_team ON public."policy_rules";
CREATE POLICY exact_team_select ON public."policy_rules" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_POLICY') AND security.scope_row_permitted('policy_rules',to_jsonb(policy_rules),'select'));
CREATE POLICY exact_team_insert ON public."policy_rules" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_POLICY') AND security.scope_row_permitted('policy_rules',to_jsonb(policy_rules),'insert'));
CREATE POLICY exact_team_update ON public."policy_rules" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_POLICY') AND security.scope_row_permitted('policy_rules',to_jsonb(policy_rules),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_POLICY') AND security.scope_row_permitted('policy_rules',to_jsonb(policy_rules),'update'));
CREATE POLICY exact_team_delete ON public."policy_rules" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_POLICY') AND security.scope_row_permitted('policy_rules',to_jsonb(policy_rules),'delete'));
DROP POLICY exact_team ON public."policy_bindings";
CREATE POLICY exact_team_select ON public."policy_bindings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_BINDING') AND security.scope_row_permitted('policy_bindings',to_jsonb(policy_bindings),'select'));
CREATE POLICY exact_team_insert ON public."policy_bindings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_BINDING') AND security.scope_row_permitted('policy_bindings',to_jsonb(policy_bindings),'insert'));
CREATE POLICY exact_team_update ON public."policy_bindings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_BINDING') AND security.scope_row_permitted('policy_bindings',to_jsonb(policy_bindings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_BINDING') AND security.scope_row_permitted('policy_bindings',to_jsonb(policy_bindings),'update'));
CREATE POLICY exact_team_delete ON public."policy_bindings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_BINDING') AND security.scope_row_permitted('policy_bindings',to_jsonb(policy_bindings),'delete'));
DROP POLICY exact_team ON public."approval_requests";
CREATE POLICY exact_team_select ON public."approval_requests" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('approval_requests',to_jsonb(approval_requests),'select'));
CREATE POLICY exact_team_insert ON public."approval_requests" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('approval_requests',to_jsonb(approval_requests),'insert'));
CREATE POLICY exact_team_update ON public."approval_requests" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('approval_requests',to_jsonb(approval_requests),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('approval_requests',to_jsonb(approval_requests),'update'));
CREATE POLICY exact_team_delete ON public."approval_requests" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('approval_requests',to_jsonb(approval_requests),'delete'));
DROP POLICY exact_team ON public."audit_logs";
CREATE POLICY exact_team_select ON public."audit_logs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "owning_team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('audit_logs',to_jsonb(audit_logs),'select'));
CREATE POLICY exact_team_insert ON public."audit_logs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "owning_team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('audit_logs',to_jsonb(audit_logs),'insert'));
DROP POLICY exact_team ON public."token_ledger_events";
CREATE POLICY exact_team_select ON public."token_ledger_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('token_ledger_events',to_jsonb(token_ledger_events),'select'));
CREATE POLICY exact_team_insert ON public."token_ledger_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('token_ledger_events',to_jsonb(token_ledger_events),'insert'));
CREATE POLICY exact_team_update ON public."token_ledger_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('token_ledger_events',to_jsonb(token_ledger_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('token_ledger_events',to_jsonb(token_ledger_events),'update'));
CREATE POLICY exact_team_delete ON public."token_ledger_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('token_ledger_events',to_jsonb(token_ledger_events),'delete'));
DROP POLICY exact_team ON public."budgets";
CREATE POLICY exact_team_select ON public."budgets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CAP') AND security.scope_row_permitted('budgets',to_jsonb(budgets),'select'));
CREATE POLICY exact_team_insert ON public."budgets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CAP') AND security.scope_row_permitted('budgets',to_jsonb(budgets),'insert'));
CREATE POLICY exact_team_update ON public."budgets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CAP') AND security.scope_row_permitted('budgets',to_jsonb(budgets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CAP') AND security.scope_row_permitted('budgets',to_jsonb(budgets),'update'));
CREATE POLICY exact_team_delete ON public."budgets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CAP') AND security.scope_row_permitted('budgets',to_jsonb(budgets),'delete'));
DROP POLICY exact_team ON public."budget_alerts";
CREATE POLICY exact_team_select ON public."budget_alerts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_alerts',to_jsonb(budget_alerts),'select'));
CREATE POLICY exact_team_insert ON public."budget_alerts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_alerts',to_jsonb(budget_alerts),'insert'));
CREATE POLICY exact_team_update ON public."budget_alerts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_alerts',to_jsonb(budget_alerts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_alerts',to_jsonb(budget_alerts),'update'));
CREATE POLICY exact_team_delete ON public."budget_alerts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_alerts',to_jsonb(budget_alerts),'delete'));
DROP POLICY exact_team ON public."budget_reservations";
CREATE POLICY exact_team_select ON public."budget_reservations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_reservations',to_jsonb(budget_reservations),'select'));
CREATE POLICY exact_team_insert ON public."budget_reservations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_reservations',to_jsonb(budget_reservations),'insert'));
CREATE POLICY exact_team_update ON public."budget_reservations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_reservations',to_jsonb(budget_reservations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_reservations',to_jsonb(budget_reservations),'update'));
CREATE POLICY exact_team_delete ON public."budget_reservations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('budget_reservations',to_jsonb(budget_reservations),'delete'));
DROP POLICY exact_team ON public."model_pricing_profiles";
CREATE POLICY exact_team_select ON public."model_pricing_profiles" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PRICE_PROFILE') AND security.scope_row_permitted('model_pricing_profiles',to_jsonb(model_pricing_profiles),'select'));
CREATE POLICY exact_team_insert ON public."model_pricing_profiles" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PRICE_PROFILE') AND security.scope_row_permitted('model_pricing_profiles',to_jsonb(model_pricing_profiles),'insert'));
CREATE POLICY exact_team_update ON public."model_pricing_profiles" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PRICE_PROFILE') AND security.scope_row_permitted('model_pricing_profiles',to_jsonb(model_pricing_profiles),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PRICE_PROFILE') AND security.scope_row_permitted('model_pricing_profiles',to_jsonb(model_pricing_profiles),'update'));
CREATE POLICY exact_team_delete ON public."model_pricing_profiles" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_PRICE_PROFILE') AND security.scope_row_permitted('model_pricing_profiles',to_jsonb(model_pricing_profiles),'delete'));
DROP POLICY exact_team ON public."connector_usage_events";
CREATE POLICY exact_team_select ON public."connector_usage_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('connector_usage_events',to_jsonb(connector_usage_events),'select'));
CREATE POLICY exact_team_insert ON public."connector_usage_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('connector_usage_events',to_jsonb(connector_usage_events),'insert'));
CREATE POLICY exact_team_update ON public."connector_usage_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('connector_usage_events',to_jsonb(connector_usage_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('connector_usage_events',to_jsonb(connector_usage_events),'update'));
CREATE POLICY exact_team_delete ON public."connector_usage_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('connector_usage_events',to_jsonb(connector_usage_events),'delete'));
DROP POLICY exact_team ON public."storage_usage_events";
CREATE POLICY exact_team_select ON public."storage_usage_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('storage_usage_events',to_jsonb(storage_usage_events),'select'));
CREATE POLICY exact_team_insert ON public."storage_usage_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('storage_usage_events',to_jsonb(storage_usage_events),'insert'));
CREATE POLICY exact_team_update ON public."storage_usage_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('storage_usage_events',to_jsonb(storage_usage_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('storage_usage_events',to_jsonb(storage_usage_events),'update'));
CREATE POLICY exact_team_delete ON public."storage_usage_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('storage_usage_events',to_jsonb(storage_usage_events),'delete'));
DROP POLICY exact_team ON public."thoughts";
CREATE POLICY exact_team_select ON public."thoughts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thoughts',to_jsonb(thoughts),'select'));
CREATE POLICY exact_team_insert ON public."thoughts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thoughts',to_jsonb(thoughts),'insert'));
CREATE POLICY exact_team_update ON public."thoughts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thoughts',to_jsonb(thoughts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thoughts',to_jsonb(thoughts),'update'));
CREATE POLICY exact_team_delete ON public."thoughts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thoughts',to_jsonb(thoughts),'delete'));
DROP POLICY exact_team ON public."knowledge_spaces";
CREATE POLICY exact_team_select ON public."knowledge_spaces" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_spaces',to_jsonb(knowledge_spaces),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_spaces" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_spaces',to_jsonb(knowledge_spaces),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_spaces" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_spaces',to_jsonb(knowledge_spaces),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_spaces',to_jsonb(knowledge_spaces),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_spaces" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_spaces',to_jsonb(knowledge_spaces),'delete'));
DROP POLICY exact_team ON public."knowledge_space_members";
CREATE POLICY exact_team_select ON public."knowledge_space_members" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_space_members',to_jsonb(knowledge_space_members),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_space_members" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_space_members',to_jsonb(knowledge_space_members),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_space_members" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_space_members',to_jsonb(knowledge_space_members),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_space_members',to_jsonb(knowledge_space_members),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_space_members" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_space_members',to_jsonb(knowledge_space_members),'delete'));
DROP POLICY exact_team ON public."knowledge_pages";
CREATE POLICY exact_team_select ON public."knowledge_pages" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_pages',to_jsonb(knowledge_pages),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_pages" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_pages',to_jsonb(knowledge_pages),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_pages" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_pages',to_jsonb(knowledge_pages),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_pages',to_jsonb(knowledge_pages),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_pages" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_pages',to_jsonb(knowledge_pages),'delete'));
DROP POLICY exact_team ON public."spreadsheet_heads";
CREATE POLICY exact_team_select ON public."spreadsheet_heads" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_heads',to_jsonb(spreadsheet_heads),'select'));
CREATE POLICY exact_team_insert ON public."spreadsheet_heads" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_heads',to_jsonb(spreadsheet_heads),'insert'));
CREATE POLICY exact_team_update ON public."spreadsheet_heads" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_heads',to_jsonb(spreadsheet_heads),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_heads',to_jsonb(spreadsheet_heads),'update'));
CREATE POLICY exact_team_delete ON public."spreadsheet_heads" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_heads',to_jsonb(spreadsheet_heads),'delete'));
DROP POLICY exact_team ON public."spreadsheet_op_batches";
CREATE POLICY exact_team_select ON public."spreadsheet_op_batches" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_op_batches',to_jsonb(spreadsheet_op_batches),'select'));
CREATE POLICY exact_team_insert ON public."spreadsheet_op_batches" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_op_batches',to_jsonb(spreadsheet_op_batches),'insert'));
CREATE POLICY exact_team_update ON public."spreadsheet_op_batches" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_op_batches',to_jsonb(spreadsheet_op_batches),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_op_batches',to_jsonb(spreadsheet_op_batches),'update'));
CREATE POLICY exact_team_delete ON public."spreadsheet_op_batches" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('spreadsheet_op_batches',to_jsonb(spreadsheet_op_batches),'delete'));
DROP POLICY exact_team ON public."knowledge_page_shares";
CREATE POLICY exact_team_select ON public."knowledge_page_shares" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_shares',to_jsonb(knowledge_page_shares),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_shares" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_shares',to_jsonb(knowledge_page_shares),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_shares" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_shares',to_jsonb(knowledge_page_shares),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_shares',to_jsonb(knowledge_page_shares),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_shares" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_shares',to_jsonb(knowledge_page_shares),'delete'));
DROP POLICY exact_team ON public."knowledge_page_versions";
CREATE POLICY exact_team_select ON public."knowledge_page_versions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_versions',to_jsonb(knowledge_page_versions),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_versions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_versions',to_jsonb(knowledge_page_versions),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_versions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_versions',to_jsonb(knowledge_page_versions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_versions',to_jsonb(knowledge_page_versions),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_versions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_versions',to_jsonb(knowledge_page_versions),'delete'));
DROP POLICY exact_team ON public."knowledge_document_evidence";
CREATE POLICY exact_team_select ON public."knowledge_document_evidence" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_document_evidence',to_jsonb(knowledge_document_evidence),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_document_evidence" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_document_evidence',to_jsonb(knowledge_document_evidence),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_document_evidence" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_document_evidence',to_jsonb(knowledge_document_evidence),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_document_evidence',to_jsonb(knowledge_document_evidence),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_document_evidence" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_document_evidence',to_jsonb(knowledge_document_evidence),'delete'));
DROP POLICY exact_team ON public."agent_core_documents";
CREATE POLICY exact_team_select ON public."agent_core_documents" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_documents',to_jsonb(agent_core_documents),'select'));
CREATE POLICY exact_team_insert ON public."agent_core_documents" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_documents',to_jsonb(agent_core_documents),'insert'));
CREATE POLICY exact_team_update ON public."agent_core_documents" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_documents',to_jsonb(agent_core_documents),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_documents',to_jsonb(agent_core_documents),'update'));
CREATE POLICY exact_team_delete ON public."agent_core_documents" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_documents',to_jsonb(agent_core_documents),'delete'));
DROP POLICY exact_team ON public."personal_agent_core_overlays";
CREATE POLICY exact_team_select ON public."personal_agent_core_overlays" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('personal_agent_core_overlays',to_jsonb(personal_agent_core_overlays),'select'));
CREATE POLICY exact_team_insert ON public."personal_agent_core_overlays" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('personal_agent_core_overlays',to_jsonb(personal_agent_core_overlays),'insert'));
CREATE POLICY exact_team_update ON public."personal_agent_core_overlays" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('personal_agent_core_overlays',to_jsonb(personal_agent_core_overlays),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('personal_agent_core_overlays',to_jsonb(personal_agent_core_overlays),'update'));
CREATE POLICY exact_team_delete ON public."personal_agent_core_overlays" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('personal_agent_core_overlays',to_jsonb(personal_agent_core_overlays),'delete'));
DROP POLICY exact_team ON public."run_core_document_snapshots";
CREATE POLICY exact_team_select ON public."run_core_document_snapshots" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_core_document_snapshots',to_jsonb(run_core_document_snapshots),'select'));
CREATE POLICY exact_team_insert ON public."run_core_document_snapshots" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_core_document_snapshots',to_jsonb(run_core_document_snapshots),'insert'));
CREATE POLICY exact_team_update ON public."run_core_document_snapshots" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_core_document_snapshots',to_jsonb(run_core_document_snapshots),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_core_document_snapshots',to_jsonb(run_core_document_snapshots),'update'));
CREATE POLICY exact_team_delete ON public."run_core_document_snapshots" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('run_core_document_snapshots',to_jsonb(run_core_document_snapshots),'delete'));
DROP POLICY exact_team ON public."agent_core_document_migrations";
CREATE POLICY exact_team_select ON public."agent_core_document_migrations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_document_migrations',to_jsonb(agent_core_document_migrations),'select'));
CREATE POLICY exact_team_insert ON public."agent_core_document_migrations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_document_migrations',to_jsonb(agent_core_document_migrations),'insert'));
CREATE POLICY exact_team_update ON public."agent_core_document_migrations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_document_migrations',to_jsonb(agent_core_document_migrations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_document_migrations',to_jsonb(agent_core_document_migrations),'update'));
CREATE POLICY exact_team_delete ON public."agent_core_document_migrations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_core_document_migrations',to_jsonb(agent_core_document_migrations),'delete'));
DROP POLICY exact_team ON public."knowledge_page_version_basis_scopes";
CREATE POLICY exact_team_select ON public."knowledge_page_version_basis_scopes" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_basis_scopes',to_jsonb(knowledge_page_version_basis_scopes),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_version_basis_scopes" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_basis_scopes',to_jsonb(knowledge_page_version_basis_scopes),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_version_basis_scopes" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_basis_scopes',to_jsonb(knowledge_page_version_basis_scopes),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_basis_scopes',to_jsonb(knowledge_page_version_basis_scopes),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_version_basis_scopes" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_basis_scopes',to_jsonb(knowledge_page_version_basis_scopes),'delete'));
DROP POLICY exact_team ON public."knowledge_page_version_disclosure_sources";
CREATE POLICY exact_team_select ON public."knowledge_page_version_disclosure_sources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_disclosure_sources',to_jsonb(knowledge_page_version_disclosure_sources),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_version_disclosure_sources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_disclosure_sources',to_jsonb(knowledge_page_version_disclosure_sources),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_version_disclosure_sources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_disclosure_sources',to_jsonb(knowledge_page_version_disclosure_sources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_disclosure_sources',to_jsonb(knowledge_page_version_disclosure_sources),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_version_disclosure_sources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_version_disclosure_sources',to_jsonb(knowledge_page_version_disclosure_sources),'delete'));
DROP POLICY exact_team ON public."knowledge_page_chunks";
CREATE POLICY exact_team_select ON public."knowledge_page_chunks" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_chunks',to_jsonb(knowledge_page_chunks),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_chunks" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_chunks',to_jsonb(knowledge_page_chunks),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_chunks" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_chunks',to_jsonb(knowledge_page_chunks),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_chunks',to_jsonb(knowledge_page_chunks),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_chunks" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_chunks',to_jsonb(knowledge_page_chunks),'delete'));
DROP POLICY exact_team ON public."knowledge_page_links";
CREATE POLICY exact_team_select ON public."knowledge_page_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_links',to_jsonb(knowledge_page_links),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_links',to_jsonb(knowledge_page_links),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_links',to_jsonb(knowledge_page_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_links',to_jsonb(knowledge_page_links),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_links',to_jsonb(knowledge_page_links),'delete'));
DROP POLICY exact_team ON public."page_labels";
CREATE POLICY exact_team_select ON public."page_labels" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('page_labels',to_jsonb(page_labels),'select'));
CREATE POLICY exact_team_insert ON public."page_labels" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('page_labels',to_jsonb(page_labels),'insert'));
CREATE POLICY exact_team_update ON public."page_labels" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('page_labels',to_jsonb(page_labels),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('page_labels',to_jsonb(page_labels),'update'));
CREATE POLICY exact_team_delete ON public."page_labels" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('page_labels',to_jsonb(page_labels),'delete'));
DROP POLICY exact_team ON public."knowledge_page_annotations";
CREATE POLICY exact_team_select ON public."knowledge_page_annotations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotations',to_jsonb(knowledge_page_annotations),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_annotations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotations',to_jsonb(knowledge_page_annotations),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_annotations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotations',to_jsonb(knowledge_page_annotations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotations',to_jsonb(knowledge_page_annotations),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_annotations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotations',to_jsonb(knowledge_page_annotations),'delete'));
DROP POLICY exact_team ON public."knowledge_page_annotation_reactions";
CREATE POLICY exact_team_select ON public."knowledge_page_annotation_reactions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotation_reactions',to_jsonb(knowledge_page_annotation_reactions),'select'));
CREATE POLICY exact_team_insert ON public."knowledge_page_annotation_reactions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotation_reactions',to_jsonb(knowledge_page_annotation_reactions),'insert'));
CREATE POLICY exact_team_update ON public."knowledge_page_annotation_reactions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotation_reactions',to_jsonb(knowledge_page_annotation_reactions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotation_reactions',to_jsonb(knowledge_page_annotation_reactions),'update'));
CREATE POLICY exact_team_delete ON public."knowledge_page_annotation_reactions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('knowledge_page_annotation_reactions',to_jsonb(knowledge_page_annotation_reactions),'delete'));
DROP POLICY exact_team ON public."thought_reasonings";
CREATE POLICY exact_team_select ON public."thought_reasonings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_reasonings',to_jsonb(thought_reasonings),'select'));
CREATE POLICY exact_team_insert ON public."thought_reasonings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_reasonings',to_jsonb(thought_reasonings),'insert'));
CREATE POLICY exact_team_update ON public."thought_reasonings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_reasonings',to_jsonb(thought_reasonings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_reasonings',to_jsonb(thought_reasonings),'update'));
CREATE POLICY exact_team_delete ON public."thought_reasonings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_reasonings',to_jsonb(thought_reasonings),'delete'));
DROP POLICY exact_team ON public."thought_links";
CREATE POLICY exact_team_select ON public."thought_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_links',to_jsonb(thought_links),'select'));
CREATE POLICY exact_team_insert ON public."thought_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_links',to_jsonb(thought_links),'insert'));
CREATE POLICY exact_team_update ON public."thought_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_links',to_jsonb(thought_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_links',to_jsonb(thought_links),'update'));
CREATE POLICY exact_team_delete ON public."thought_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_links',to_jsonb(thought_links),'delete'));
DROP POLICY exact_team ON public."thought_audit_logs";
CREATE POLICY exact_team_select ON public."thought_audit_logs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_audit_logs',to_jsonb(thought_audit_logs),'select'));
CREATE POLICY exact_team_insert ON public."thought_audit_logs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_audit_logs',to_jsonb(thought_audit_logs),'insert'));
CREATE POLICY exact_team_update ON public."thought_audit_logs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_audit_logs',to_jsonb(thought_audit_logs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_audit_logs',to_jsonb(thought_audit_logs),'update'));
CREATE POLICY exact_team_delete ON public."thought_audit_logs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_audit_logs',to_jsonb(thought_audit_logs),'delete'));
DROP POLICY exact_team ON public."thought_recalls";
CREATE POLICY exact_team_select ON public."thought_recalls" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_recalls',to_jsonb(thought_recalls),'select'));
CREATE POLICY exact_team_insert ON public."thought_recalls" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_recalls',to_jsonb(thought_recalls),'insert'));
CREATE POLICY exact_team_update ON public."thought_recalls" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_recalls',to_jsonb(thought_recalls),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_recalls',to_jsonb(thought_recalls),'update'));
CREATE POLICY exact_team_delete ON public."thought_recalls" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('thought_recalls',to_jsonb(thought_recalls),'delete'));
DROP POLICY exact_team ON public."calls";
CREATE POLICY exact_team_select ON public."calls" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('calls',to_jsonb(calls),'select'));
CREATE POLICY exact_team_insert ON public."calls" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('calls',to_jsonb(calls),'insert'));
CREATE POLICY exact_team_update ON public."calls" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('calls',to_jsonb(calls),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('calls',to_jsonb(calls),'update'));
CREATE POLICY exact_team_delete ON public."calls" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('calls',to_jsonb(calls),'delete'));
DROP POLICY exact_team ON public."call_invites";
CREATE POLICY exact_team_select ON public."call_invites" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_invites',to_jsonb(call_invites),'select'));
CREATE POLICY exact_team_insert ON public."call_invites" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_invites',to_jsonb(call_invites),'insert'));
CREATE POLICY exact_team_update ON public."call_invites" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_invites',to_jsonb(call_invites),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_invites',to_jsonb(call_invites),'update'));
CREATE POLICY exact_team_delete ON public."call_invites" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_invites',to_jsonb(call_invites),'delete'));
DROP POLICY exact_team ON public."call_participants";
CREATE POLICY exact_team_select ON public."call_participants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_participants',to_jsonb(call_participants),'select'));
CREATE POLICY exact_team_insert ON public."call_participants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_participants',to_jsonb(call_participants),'insert'));
CREATE POLICY exact_team_update ON public."call_participants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_participants',to_jsonb(call_participants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_participants',to_jsonb(call_participants),'update'));
CREATE POLICY exact_team_delete ON public."call_participants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('call_participants',to_jsonb(call_participants),'delete'));
DROP POLICY exact_team ON public."mcp_oauth_secret";
CREATE POLICY exact_team_select ON public."mcp_oauth_secret" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_secret',to_jsonb(mcp_oauth_secret),'select'));
CREATE POLICY exact_team_insert ON public."mcp_oauth_secret" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_secret',to_jsonb(mcp_oauth_secret),'insert'));
CREATE POLICY exact_team_update ON public."mcp_oauth_secret" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_secret',to_jsonb(mcp_oauth_secret),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_secret',to_jsonb(mcp_oauth_secret),'update'));
CREATE POLICY exact_team_delete ON public."mcp_oauth_secret" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_secret',to_jsonb(mcp_oauth_secret),'delete'));
DROP POLICY exact_team ON public."secrets";
CREATE POLICY exact_team_select ON public."secrets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secrets',to_jsonb(secrets),'select'));
CREATE POLICY exact_team_insert ON public."secrets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secrets',to_jsonb(secrets),'insert'));
CREATE POLICY exact_team_update ON public."secrets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secrets',to_jsonb(secrets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secrets',to_jsonb(secrets),'update'));
CREATE POLICY exact_team_delete ON public."secrets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secrets',to_jsonb(secrets),'delete'));
DROP POLICY exact_team ON public."secret_grants";
CREATE POLICY exact_team_select ON public."secret_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secret_grants',to_jsonb(secret_grants),'select'));
CREATE POLICY exact_team_insert ON public."secret_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secret_grants',to_jsonb(secret_grants),'insert'));
CREATE POLICY exact_team_update ON public."secret_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secret_grants',to_jsonb(secret_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secret_grants',to_jsonb(secret_grants),'update'));
CREATE POLICY exact_team_delete ON public."secret_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('secret_grants',to_jsonb(secret_grants),'delete'));
DROP POLICY exact_team ON public."product_webhook_secrets";
CREATE POLICY exact_team_select ON public."product_webhook_secrets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_webhook_secrets',to_jsonb(product_webhook_secrets),'select'));
CREATE POLICY exact_team_insert ON public."product_webhook_secrets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_webhook_secrets',to_jsonb(product_webhook_secrets),'insert'));
CREATE POLICY exact_team_update ON public."product_webhook_secrets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_webhook_secrets',to_jsonb(product_webhook_secrets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_webhook_secrets',to_jsonb(product_webhook_secrets),'update'));
CREATE POLICY exact_team_delete ON public."product_webhook_secrets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('product_webhook_secrets',to_jsonb(product_webhook_secrets),'delete'));
DROP POLICY exact_team ON public."mcp_oauth_states";
CREATE POLICY exact_team_select ON public."mcp_oauth_states" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_states',to_jsonb(mcp_oauth_states),'select'));
CREATE POLICY exact_team_insert ON public."mcp_oauth_states" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_states',to_jsonb(mcp_oauth_states),'insert'));
CREATE POLICY exact_team_update ON public."mcp_oauth_states" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_states',to_jsonb(mcp_oauth_states),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_states',to_jsonb(mcp_oauth_states),'update'));
CREATE POLICY exact_team_delete ON public."mcp_oauth_states" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mcp_oauth_states',to_jsonb(mcp_oauth_states),'delete'));
DROP POLICY exact_team ON public."mcp_oauth_clients";
CREATE POLICY exact_team_select ON public."mcp_oauth_clients" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CLIENT') AND security.scope_row_permitted('mcp_oauth_clients',to_jsonb(mcp_oauth_clients),'select'));
CREATE POLICY exact_team_insert ON public."mcp_oauth_clients" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CLIENT') AND security.scope_row_permitted('mcp_oauth_clients',to_jsonb(mcp_oauth_clients),'insert'));
CREATE POLICY exact_team_update ON public."mcp_oauth_clients" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CLIENT') AND security.scope_row_permitted('mcp_oauth_clients',to_jsonb(mcp_oauth_clients),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CLIENT') AND security.scope_row_permitted('mcp_oauth_clients',to_jsonb(mcp_oauth_clients),'update'));
CREATE POLICY exact_team_delete ON public."mcp_oauth_clients" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_CLIENT') AND security.scope_row_permitted('mcp_oauth_clients',to_jsonb(mcp_oauth_clients),'delete'));
DROP POLICY exact_team ON public."attachments";
CREATE POLICY exact_team_select ON public."attachments" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('attachments',to_jsonb(attachments),'select'));
CREATE POLICY exact_team_insert ON public."attachments" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('attachments',to_jsonb(attachments),'insert'));
CREATE POLICY exact_team_update ON public."attachments" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('attachments',to_jsonb(attachments),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('attachments',to_jsonb(attachments),'update'));
CREATE POLICY exact_team_delete ON public."attachments" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('attachments',to_jsonb(attachments),'delete'));
DROP POLICY exact_team ON public."feedback";
CREATE POLICY exact_team_select ON public."feedback" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('feedback',to_jsonb(feedback),'select'));
CREATE POLICY exact_team_insert ON public."feedback" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('feedback',to_jsonb(feedback),'insert'));
CREATE POLICY exact_team_update ON public."feedback" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('feedback',to_jsonb(feedback),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('feedback',to_jsonb(feedback),'update'));
CREATE POLICY exact_team_delete ON public."feedback" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('feedback',to_jsonb(feedback),'delete'));
DROP POLICY exact_team ON public."push_deliveries";
CREATE POLICY exact_team_select ON public."push_deliveries" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_deliveries',to_jsonb(push_deliveries),'select'));
CREATE POLICY exact_team_insert ON public."push_deliveries" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_deliveries',to_jsonb(push_deliveries),'insert'));
CREATE POLICY exact_team_update ON public."push_deliveries" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_deliveries',to_jsonb(push_deliveries),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_deliveries',to_jsonb(push_deliveries),'update'));
CREATE POLICY exact_team_delete ON public."push_deliveries" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_deliveries',to_jsonb(push_deliveries),'delete'));
DROP POLICY exact_team ON public."push_send_claims";
CREATE POLICY exact_team_select ON public."push_send_claims" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_send_claims',to_jsonb(push_send_claims),'select'));
CREATE POLICY exact_team_insert ON public."push_send_claims" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_send_claims',to_jsonb(push_send_claims),'insert'));
CREATE POLICY exact_team_update ON public."push_send_claims" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_send_claims',to_jsonb(push_send_claims),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_send_claims',to_jsonb(push_send_claims),'update'));
CREATE POLICY exact_team_delete ON public."push_send_claims" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('push_send_claims',to_jsonb(push_send_claims),'delete'));
DROP POLICY exact_team ON public."comms_connections";
CREATE POLICY exact_team_select ON public."comms_connections" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connections',to_jsonb(comms_connections),'select'));
CREATE POLICY exact_team_insert ON public."comms_connections" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connections',to_jsonb(comms_connections),'insert'));
CREATE POLICY exact_team_update ON public."comms_connections" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connections',to_jsonb(comms_connections),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connections',to_jsonb(comms_connections),'update'));
CREATE POLICY exact_team_delete ON public."comms_connections" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connections',to_jsonb(comms_connections),'delete'));
DROP POLICY exact_team ON public."gmail_draft_actions";
CREATE POLICY exact_team_select ON public."gmail_draft_actions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('gmail_draft_actions',to_jsonb(gmail_draft_actions),'select'));
CREATE POLICY exact_team_insert ON public."gmail_draft_actions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('gmail_draft_actions',to_jsonb(gmail_draft_actions),'insert'));
CREATE POLICY exact_team_update ON public."gmail_draft_actions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('gmail_draft_actions',to_jsonb(gmail_draft_actions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('gmail_draft_actions',to_jsonb(gmail_draft_actions),'update'));
CREATE POLICY exact_team_delete ON public."gmail_draft_actions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('gmail_draft_actions',to_jsonb(gmail_draft_actions),'delete'));
DROP POLICY exact_team ON public."send_authorization_grants";
CREATE POLICY exact_team_select ON public."send_authorization_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('send_authorization_grants',to_jsonb(send_authorization_grants),'select'));
CREATE POLICY exact_team_insert ON public."send_authorization_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('send_authorization_grants',to_jsonb(send_authorization_grants),'insert'));
CREATE POLICY exact_team_update ON public."send_authorization_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('send_authorization_grants',to_jsonb(send_authorization_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('send_authorization_grants',to_jsonb(send_authorization_grants),'update'));
CREATE POLICY exact_team_delete ON public."send_authorization_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('send_authorization_grants',to_jsonb(send_authorization_grants),'delete'));
DROP POLICY exact_team ON public."comms_connection_credentials";
CREATE POLICY exact_team_select ON public."comms_connection_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connection_credentials',to_jsonb(comms_connection_credentials),'select'));
CREATE POLICY exact_team_insert ON public."comms_connection_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connection_credentials',to_jsonb(comms_connection_credentials),'insert'));
CREATE POLICY exact_team_update ON public."comms_connection_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connection_credentials',to_jsonb(comms_connection_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connection_credentials',to_jsonb(comms_connection_credentials),'update'));
CREATE POLICY exact_team_delete ON public."comms_connection_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_connection_credentials',to_jsonb(comms_connection_credentials),'delete'));
DROP POLICY exact_team ON public."comms_oauth_states";
CREATE POLICY exact_team_select ON public."comms_oauth_states" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_oauth_states',to_jsonb(comms_oauth_states),'select'));
CREATE POLICY exact_team_insert ON public."comms_oauth_states" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_oauth_states',to_jsonb(comms_oauth_states),'insert'));
CREATE POLICY exact_team_update ON public."comms_oauth_states" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_oauth_states',to_jsonb(comms_oauth_states),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_oauth_states',to_jsonb(comms_oauth_states),'update'));
CREATE POLICY exact_team_delete ON public."comms_oauth_states" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_oauth_states',to_jsonb(comms_oauth_states),'delete'));
DROP POLICY exact_team ON public."comms_resources";
CREATE POLICY exact_team_select ON public."comms_resources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_resources',to_jsonb(comms_resources),'select'));
CREATE POLICY exact_team_insert ON public."comms_resources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_resources',to_jsonb(comms_resources),'insert'));
CREATE POLICY exact_team_update ON public."comms_resources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_resources',to_jsonb(comms_resources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_resources',to_jsonb(comms_resources),'update'));
CREATE POLICY exact_team_delete ON public."comms_resources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_resources',to_jsonb(comms_resources),'delete'));
DROP POLICY exact_team ON public."comms_sync_jobs";
CREATE POLICY exact_team_select ON public."comms_sync_jobs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_sync_jobs',to_jsonb(comms_sync_jobs),'select'));
CREATE POLICY exact_team_insert ON public."comms_sync_jobs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_sync_jobs',to_jsonb(comms_sync_jobs),'insert'));
CREATE POLICY exact_team_update ON public."comms_sync_jobs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_sync_jobs',to_jsonb(comms_sync_jobs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_sync_jobs',to_jsonb(comms_sync_jobs),'update'));
CREATE POLICY exact_team_delete ON public."comms_sync_jobs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_sync_jobs',to_jsonb(comms_sync_jobs),'delete'));
DROP POLICY exact_team ON public."comms_events";
CREATE POLICY exact_team_select ON public."comms_events" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_events',to_jsonb(comms_events),'select'));
CREATE POLICY exact_team_insert ON public."comms_events" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_events',to_jsonb(comms_events),'insert'));
CREATE POLICY exact_team_update ON public."comms_events" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_events',to_jsonb(comms_events),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_events',to_jsonb(comms_events),'update'));
CREATE POLICY exact_team_delete ON public."comms_events" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_events',to_jsonb(comms_events),'delete'));
DROP POLICY exact_team ON public."comms_subscriptions";
CREATE POLICY exact_team_select ON public."comms_subscriptions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_subscriptions',to_jsonb(comms_subscriptions),'select'));
CREATE POLICY exact_team_insert ON public."comms_subscriptions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_subscriptions',to_jsonb(comms_subscriptions),'insert'));
CREATE POLICY exact_team_update ON public."comms_subscriptions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_subscriptions',to_jsonb(comms_subscriptions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_subscriptions',to_jsonb(comms_subscriptions),'update'));
CREATE POLICY exact_team_delete ON public."comms_subscriptions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_subscriptions',to_jsonb(comms_subscriptions),'delete'));
DROP POLICY exact_team ON public."dashboards";
CREATE POLICY exact_team_select ON public."dashboards" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboards',to_jsonb(dashboards),'select'));
CREATE POLICY exact_team_insert ON public."dashboards" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboards',to_jsonb(dashboards),'insert'));
CREATE POLICY exact_team_update ON public."dashboards" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboards',to_jsonb(dashboards),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboards',to_jsonb(dashboards),'update'));
CREATE POLICY exact_team_delete ON public."dashboards" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboards',to_jsonb(dashboards),'delete'));
DROP POLICY exact_team ON public."dashboard_data_sources";
CREATE POLICY exact_team_select ON public."dashboard_data_sources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_data_sources',to_jsonb(dashboard_data_sources),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_data_sources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_data_sources',to_jsonb(dashboard_data_sources),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_data_sources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_data_sources',to_jsonb(dashboard_data_sources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_data_sources',to_jsonb(dashboard_data_sources),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_data_sources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_data_sources',to_jsonb(dashboard_data_sources),'delete'));
DROP POLICY exact_team ON public."dashboard_datasets";
CREATE POLICY exact_team_select ON public."dashboard_datasets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_datasets',to_jsonb(dashboard_datasets),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_datasets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_datasets',to_jsonb(dashboard_datasets),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_datasets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_datasets',to_jsonb(dashboard_datasets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_datasets',to_jsonb(dashboard_datasets),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_datasets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_datasets',to_jsonb(dashboard_datasets),'delete'));
DROP POLICY exact_team ON public."dashboard_source_materials";
CREATE POLICY exact_team_select ON public."dashboard_source_materials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_source_materials',to_jsonb(dashboard_source_materials),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_source_materials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_source_materials',to_jsonb(dashboard_source_materials),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_source_materials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_source_materials',to_jsonb(dashboard_source_materials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_source_materials',to_jsonb(dashboard_source_materials),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_source_materials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_source_materials',to_jsonb(dashboard_source_materials),'delete'));
DROP POLICY exact_team ON public."dashboard_widgets";
CREATE POLICY exact_team_select ON public."dashboard_widgets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widgets',to_jsonb(dashboard_widgets),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_widgets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widgets',to_jsonb(dashboard_widgets),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_widgets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widgets',to_jsonb(dashboard_widgets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widgets',to_jsonb(dashboard_widgets),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_widgets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widgets',to_jsonb(dashboard_widgets),'delete'));
DROP POLICY exact_team ON public."dashboard_widget_snapshots";
CREATE POLICY exact_team_select ON public."dashboard_widget_snapshots" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widget_snapshots',to_jsonb(dashboard_widget_snapshots),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_widget_snapshots" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widget_snapshots',to_jsonb(dashboard_widget_snapshots),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_widget_snapshots" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widget_snapshots',to_jsonb(dashboard_widget_snapshots),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widget_snapshots',to_jsonb(dashboard_widget_snapshots),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_widget_snapshots" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_widget_snapshots',to_jsonb(dashboard_widget_snapshots),'delete'));
DROP POLICY exact_team ON public."dashboard_versions";
CREATE POLICY exact_team_select ON public."dashboard_versions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_versions',to_jsonb(dashboard_versions),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_versions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_versions',to_jsonb(dashboard_versions),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_versions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_versions',to_jsonb(dashboard_versions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_versions',to_jsonb(dashboard_versions),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_versions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_versions',to_jsonb(dashboard_versions),'delete'));
DROP POLICY exact_team ON public."dashboard_deltas";
CREATE POLICY exact_team_select ON public."dashboard_deltas" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_deltas',to_jsonb(dashboard_deltas),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_deltas" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_deltas',to_jsonb(dashboard_deltas),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_deltas" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_deltas',to_jsonb(dashboard_deltas),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_deltas',to_jsonb(dashboard_deltas),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_deltas" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_deltas',to_jsonb(dashboard_deltas),'delete'));
DROP POLICY exact_team ON public."dashboard_grants";
CREATE POLICY exact_team_select ON public."dashboard_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_grants',to_jsonb(dashboard_grants),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_grants',to_jsonb(dashboard_grants),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_grants',to_jsonb(dashboard_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_grants',to_jsonb(dashboard_grants),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_grants',to_jsonb(dashboard_grants),'delete'));
DROP POLICY exact_team ON public."dashboard_embed_placements";
CREATE POLICY exact_team_select ON public."dashboard_embed_placements" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_embed_placements',to_jsonb(dashboard_embed_placements),'select'));
CREATE POLICY exact_team_insert ON public."dashboard_embed_placements" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_embed_placements',to_jsonb(dashboard_embed_placements),'insert'));
CREATE POLICY exact_team_update ON public."dashboard_embed_placements" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_embed_placements',to_jsonb(dashboard_embed_placements),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_embed_placements',to_jsonb(dashboard_embed_placements),'update'));
CREATE POLICY exact_team_delete ON public."dashboard_embed_placements" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('dashboard_embed_placements',to_jsonb(dashboard_embed_placements),'delete'));
DROP POLICY exact_team ON public."agent_mailboxes";
CREATE POLICY exact_team_select ON public."agent_mailboxes" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailboxes',to_jsonb(agent_mailboxes),'select'));
CREATE POLICY exact_team_insert ON public."agent_mailboxes" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailboxes',to_jsonb(agent_mailboxes),'insert'));
CREATE POLICY exact_team_update ON public."agent_mailboxes" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailboxes',to_jsonb(agent_mailboxes),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailboxes',to_jsonb(agent_mailboxes),'update'));
CREATE POLICY exact_team_delete ON public."agent_mailboxes" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_mailboxes',to_jsonb(agent_mailboxes),'delete'));
DROP POLICY exact_team ON public."email_domains";
CREATE POLICY exact_team_select ON public."email_domains" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG') AND security.scope_row_permitted('email_domains',to_jsonb(email_domains),'select'));
CREATE POLICY exact_team_insert ON public."email_domains" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG') AND security.scope_row_permitted('email_domains',to_jsonb(email_domains),'insert'));
CREATE POLICY exact_team_update ON public."email_domains" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG') AND security.scope_row_permitted('email_domains',to_jsonb(email_domains),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG') AND security.scope_row_permitted('email_domains',to_jsonb(email_domains),'update'));
CREATE POLICY exact_team_delete ON public."email_domains" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG') AND security.scope_row_permitted('email_domains',to_jsonb(email_domains),'delete'));
DROP POLICY exact_team ON public."email_conversations";
CREATE POLICY exact_team_select ON public."email_conversations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_conversations',to_jsonb(email_conversations),'select'));
CREATE POLICY exact_team_insert ON public."email_conversations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_conversations',to_jsonb(email_conversations),'insert'));
CREATE POLICY exact_team_update ON public."email_conversations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_conversations',to_jsonb(email_conversations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_conversations',to_jsonb(email_conversations),'update'));
CREATE POLICY exact_team_delete ON public."email_conversations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_conversations',to_jsonb(email_conversations),'delete'));
DROP POLICY exact_team ON public."email_messages";
CREATE POLICY exact_team_select ON public."email_messages" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_messages',to_jsonb(email_messages),'select'));
CREATE POLICY exact_team_insert ON public."email_messages" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_messages',to_jsonb(email_messages),'insert'));
CREATE POLICY exact_team_update ON public."email_messages" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_messages',to_jsonb(email_messages),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_messages',to_jsonb(email_messages),'update'));
CREATE POLICY exact_team_delete ON public."email_messages" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('email_messages',to_jsonb(email_messages),'delete'));
DROP POLICY exact_team ON public."voice_device_credentials";
CREATE POLICY exact_team_select ON public."voice_device_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_device_credentials',to_jsonb(voice_device_credentials),'select'));
CREATE POLICY exact_team_insert ON public."voice_device_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_device_credentials',to_jsonb(voice_device_credentials),'insert'));
CREATE POLICY exact_team_update ON public."voice_device_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_device_credentials',to_jsonb(voice_device_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_device_credentials',to_jsonb(voice_device_credentials),'update'));
CREATE POLICY exact_team_delete ON public."voice_device_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_device_credentials',to_jsonb(voice_device_credentials),'delete'));
DROP POLICY exact_team ON public."voice_sessions";
CREATE POLICY exact_team_select ON public."voice_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_sessions',to_jsonb(voice_sessions),'select'));
CREATE POLICY exact_team_insert ON public."voice_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_sessions',to_jsonb(voice_sessions),'insert'));
CREATE POLICY exact_team_update ON public."voice_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_sessions',to_jsonb(voice_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_sessions',to_jsonb(voice_sessions),'update'));
CREATE POLICY exact_team_delete ON public."voice_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_sessions',to_jsonb(voice_sessions),'delete'));
DROP POLICY exact_team ON public."model_subscriptions";
CREATE POLICY exact_team_select ON public."model_subscriptions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscriptions',to_jsonb(model_subscriptions),'select'));
CREATE POLICY exact_team_insert ON public."model_subscriptions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscriptions',to_jsonb(model_subscriptions),'insert'));
CREATE POLICY exact_team_update ON public."model_subscriptions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscriptions',to_jsonb(model_subscriptions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscriptions',to_jsonb(model_subscriptions),'update'));
CREATE POLICY exact_team_delete ON public."model_subscriptions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscriptions',to_jsonb(model_subscriptions),'delete'));
DROP POLICY exact_team ON public."model_subscription_credentials";
CREATE POLICY exact_team_select ON public."model_subscription_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_credentials',to_jsonb(model_subscription_credentials),'select'));
CREATE POLICY exact_team_insert ON public."model_subscription_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_credentials',to_jsonb(model_subscription_credentials),'insert'));
CREATE POLICY exact_team_update ON public."model_subscription_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_credentials',to_jsonb(model_subscription_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_credentials',to_jsonb(model_subscription_credentials),'update'));
CREATE POLICY exact_team_delete ON public."model_subscription_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_credentials',to_jsonb(model_subscription_credentials),'delete'));
DROP POLICY exact_team ON public."model_subscription_vault_tombstones";
CREATE POLICY exact_team_select ON public."model_subscription_vault_tombstones" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_vault_tombstones',to_jsonb(model_subscription_vault_tombstones),'select'));
CREATE POLICY exact_team_insert ON public."model_subscription_vault_tombstones" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_vault_tombstones',to_jsonb(model_subscription_vault_tombstones),'insert'));
CREATE POLICY exact_team_update ON public."model_subscription_vault_tombstones" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_vault_tombstones',to_jsonb(model_subscription_vault_tombstones),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_vault_tombstones',to_jsonb(model_subscription_vault_tombstones),'update'));
CREATE POLICY exact_team_delete ON public."model_subscription_vault_tombstones" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_vault_tombstones',to_jsonb(model_subscription_vault_tombstones),'delete'));
DROP POLICY exact_team ON public."model_subscription_auth_states";
CREATE POLICY exact_team_select ON public."model_subscription_auth_states" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_auth_states',to_jsonb(model_subscription_auth_states),'select'));
CREATE POLICY exact_team_insert ON public."model_subscription_auth_states" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_auth_states',to_jsonb(model_subscription_auth_states),'insert'));
CREATE POLICY exact_team_update ON public."model_subscription_auth_states" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_auth_states',to_jsonb(model_subscription_auth_states),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_auth_states',to_jsonb(model_subscription_auth_states),'update'));
CREATE POLICY exact_team_delete ON public."model_subscription_auth_states" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('model_subscription_auth_states',to_jsonb(model_subscription_auth_states),'delete'));
DROP POLICY exact_team ON public."scoped_settings";
CREATE POLICY exact_team_select ON public."scoped_settings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') AND security.scope_row_permitted('scoped_settings',to_jsonb(scoped_settings),'select'));
CREATE POLICY exact_team_insert ON public."scoped_settings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') AND security.scope_row_permitted('scoped_settings',to_jsonb(scoped_settings),'insert'));
CREATE POLICY exact_team_update ON public."scoped_settings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') AND security.scope_row_permitted('scoped_settings',to_jsonb(scoped_settings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') AND security.scope_row_permitted('scoped_settings',to_jsonb(scoped_settings),'update'));
CREATE POLICY exact_team_delete ON public."scoped_settings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') AND security.scope_row_permitted('scoped_settings',to_jsonb(scoped_settings),'delete'));
DROP POLICY exact_team ON public."local_inference_hosts";
CREATE POLICY exact_team_select ON public."local_inference_hosts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_hosts',to_jsonb(local_inference_hosts),'select'));
CREATE POLICY exact_team_insert ON public."local_inference_hosts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_hosts',to_jsonb(local_inference_hosts),'insert'));
CREATE POLICY exact_team_update ON public."local_inference_hosts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_hosts',to_jsonb(local_inference_hosts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_hosts',to_jsonb(local_inference_hosts),'update'));
CREATE POLICY exact_team_delete ON public."local_inference_hosts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_hosts',to_jsonb(local_inference_hosts),'delete'));
DROP POLICY exact_team ON public."local_inference_host_sequences";
CREATE POLICY exact_team_select ON public."local_inference_host_sequences" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_host_sequences',to_jsonb(local_inference_host_sequences),'select'));
CREATE POLICY exact_team_insert ON public."local_inference_host_sequences" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_host_sequences',to_jsonb(local_inference_host_sequences),'insert'));
CREATE POLICY exact_team_update ON public."local_inference_host_sequences" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_host_sequences',to_jsonb(local_inference_host_sequences),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_host_sequences',to_jsonb(local_inference_host_sequences),'update'));
CREATE POLICY exact_team_delete ON public."local_inference_host_sequences" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_host_sequences',to_jsonb(local_inference_host_sequences),'delete'));
DROP POLICY exact_team ON public."agent_local_inference_bindings";
CREATE POLICY exact_team_select ON public."agent_local_inference_bindings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_local_inference_bindings',to_jsonb(agent_local_inference_bindings),'select'));
CREATE POLICY exact_team_insert ON public."agent_local_inference_bindings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_local_inference_bindings',to_jsonb(agent_local_inference_bindings),'insert'));
CREATE POLICY exact_team_update ON public."agent_local_inference_bindings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_local_inference_bindings',to_jsonb(agent_local_inference_bindings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_local_inference_bindings',to_jsonb(agent_local_inference_bindings),'update'));
CREATE POLICY exact_team_delete ON public."agent_local_inference_bindings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_local_inference_bindings',to_jsonb(agent_local_inference_bindings),'delete'));
DROP POLICY exact_team ON public."local_inference_challenges";
CREATE POLICY exact_team_select ON public."local_inference_challenges" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_challenges',to_jsonb(local_inference_challenges),'select'));
CREATE POLICY exact_team_insert ON public."local_inference_challenges" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_challenges',to_jsonb(local_inference_challenges),'insert'));
CREATE POLICY exact_team_update ON public."local_inference_challenges" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_challenges',to_jsonb(local_inference_challenges),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_challenges',to_jsonb(local_inference_challenges),'update'));
CREATE POLICY exact_team_delete ON public."local_inference_challenges" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_challenges',to_jsonb(local_inference_challenges),'delete'));
DROP POLICY exact_team ON public."local_inference_attempts";
CREATE POLICY exact_team_select ON public."local_inference_attempts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_attempts',to_jsonb(local_inference_attempts),'select'));
CREATE POLICY exact_team_insert ON public."local_inference_attempts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_attempts',to_jsonb(local_inference_attempts),'insert'));
CREATE POLICY exact_team_update ON public."local_inference_attempts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_attempts',to_jsonb(local_inference_attempts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_attempts',to_jsonb(local_inference_attempts),'update'));
CREATE POLICY exact_team_delete ON public."local_inference_attempts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_attempts',to_jsonb(local_inference_attempts),'delete'));
DROP POLICY exact_team ON public."local_inference_frames";
CREATE POLICY exact_team_select ON public."local_inference_frames" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_frames',to_jsonb(local_inference_frames),'select'));
CREATE POLICY exact_team_insert ON public."local_inference_frames" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_frames',to_jsonb(local_inference_frames),'insert'));
CREATE POLICY exact_team_update ON public."local_inference_frames" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_frames',to_jsonb(local_inference_frames),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_frames',to_jsonb(local_inference_frames),'update'));
CREATE POLICY exact_team_delete ON public."local_inference_frames" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_frames',to_jsonb(local_inference_frames),'delete'));
DROP POLICY exact_team ON public."cloud_browser_connections";
CREATE POLICY exact_team_select ON public."cloud_browser_connections" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_connections',to_jsonb(cloud_browser_connections),'select'));
CREATE POLICY exact_team_insert ON public."cloud_browser_connections" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_connections',to_jsonb(cloud_browser_connections),'insert'));
CREATE POLICY exact_team_update ON public."cloud_browser_connections" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_connections',to_jsonb(cloud_browser_connections),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_connections',to_jsonb(cloud_browser_connections),'update'));
CREATE POLICY exact_team_delete ON public."cloud_browser_connections" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_connections',to_jsonb(cloud_browser_connections),'delete'));
DROP POLICY exact_team ON public."cloud_browser_sessions";
CREATE POLICY exact_team_select ON public."cloud_browser_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_sessions',to_jsonb(cloud_browser_sessions),'select'));
CREATE POLICY exact_team_insert ON public."cloud_browser_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_sessions',to_jsonb(cloud_browser_sessions),'insert'));
CREATE POLICY exact_team_update ON public."cloud_browser_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_sessions',to_jsonb(cloud_browser_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_sessions',to_jsonb(cloud_browser_sessions),'update'));
CREATE POLICY exact_team_delete ON public."cloud_browser_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('cloud_browser_sessions',to_jsonb(cloud_browser_sessions),'delete'));
DROP POLICY exact_team ON public."browser_personal_access_grants";
CREATE POLICY exact_team_select ON public."browser_personal_access_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_personal_access_grants',to_jsonb(browser_personal_access_grants),'select'));
CREATE POLICY exact_team_insert ON public."browser_personal_access_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_personal_access_grants',to_jsonb(browser_personal_access_grants),'insert'));
CREATE POLICY exact_team_update ON public."browser_personal_access_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_personal_access_grants',to_jsonb(browser_personal_access_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_personal_access_grants',to_jsonb(browser_personal_access_grants),'update'));
CREATE POLICY exact_team_delete ON public."browser_personal_access_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_personal_access_grants',to_jsonb(browser_personal_access_grants),'delete'));
DROP POLICY exact_team ON public."browser_cookie_imports";
CREATE POLICY exact_team_select ON public."browser_cookie_imports" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_cookie_imports',to_jsonb(browser_cookie_imports),'select'));
CREATE POLICY exact_team_insert ON public."browser_cookie_imports" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_cookie_imports',to_jsonb(browser_cookie_imports),'insert'));
CREATE POLICY exact_team_update ON public."browser_cookie_imports" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_cookie_imports',to_jsonb(browser_cookie_imports),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_cookie_imports',to_jsonb(browser_cookie_imports),'update'));
CREATE POLICY exact_team_delete ON public."browser_cookie_imports" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('browser_cookie_imports',to_jsonb(browser_cookie_imports),'delete'));
DROP POLICY exact_team ON public."agent_browsers";
CREATE POLICY exact_team_select ON public."agent_browsers" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browsers',to_jsonb(agent_browsers),'select'));
CREATE POLICY exact_team_insert ON public."agent_browsers" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browsers',to_jsonb(agent_browsers),'insert'));
CREATE POLICY exact_team_update ON public."agent_browsers" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browsers',to_jsonb(agent_browsers),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browsers',to_jsonb(agent_browsers),'update'));
CREATE POLICY exact_team_delete ON public."agent_browsers" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browsers',to_jsonb(agent_browsers),'delete'));
DROP POLICY exact_team ON public."agent_browser_tabs";
CREATE POLICY exact_team_select ON public."agent_browser_tabs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_tabs',to_jsonb(agent_browser_tabs),'select'));
CREATE POLICY exact_team_insert ON public."agent_browser_tabs" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_tabs',to_jsonb(agent_browser_tabs),'insert'));
CREATE POLICY exact_team_update ON public."agent_browser_tabs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_tabs',to_jsonb(agent_browser_tabs),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_tabs',to_jsonb(agent_browser_tabs),'update'));
CREATE POLICY exact_team_delete ON public."agent_browser_tabs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_tabs',to_jsonb(agent_browser_tabs),'delete'));
DROP POLICY exact_team ON public."agent_browser_logins";
CREATE POLICY exact_team_select ON public."agent_browser_logins" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_logins',to_jsonb(agent_browser_logins),'select'));
CREATE POLICY exact_team_insert ON public."agent_browser_logins" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_logins',to_jsonb(agent_browser_logins),'insert'));
CREATE POLICY exact_team_update ON public."agent_browser_logins" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_logins',to_jsonb(agent_browser_logins),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_logins',to_jsonb(agent_browser_logins),'update'));
CREATE POLICY exact_team_delete ON public."agent_browser_logins" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_browser_logins',to_jsonb(agent_browser_logins),'delete'));
DROP POLICY exact_team ON public."mailbox_connections";
CREATE POLICY exact_team_select ON public."mailbox_connections" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connections',to_jsonb(mailbox_connections),'select'));
CREATE POLICY exact_team_insert ON public."mailbox_connections" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connections',to_jsonb(mailbox_connections),'insert'));
CREATE POLICY exact_team_update ON public."mailbox_connections" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connections',to_jsonb(mailbox_connections),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connections',to_jsonb(mailbox_connections),'update'));
CREATE POLICY exact_team_delete ON public."mailbox_connections" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connections',to_jsonb(mailbox_connections),'delete'));
DROP POLICY exact_team ON public."mailbox_send_actions";
CREATE POLICY exact_team_select ON public."mailbox_send_actions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_send_actions',to_jsonb(mailbox_send_actions),'select'));
CREATE POLICY exact_team_insert ON public."mailbox_send_actions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_send_actions',to_jsonb(mailbox_send_actions),'insert'));
CREATE POLICY exact_team_update ON public."mailbox_send_actions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_send_actions',to_jsonb(mailbox_send_actions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_send_actions',to_jsonb(mailbox_send_actions),'update'));
CREATE POLICY exact_team_delete ON public."mailbox_send_actions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_send_actions',to_jsonb(mailbox_send_actions),'delete'));
DROP POLICY exact_team ON public."mailbox_connection_credentials";
CREATE POLICY exact_team_select ON public."mailbox_connection_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_credentials',to_jsonb(mailbox_connection_credentials),'select'));
CREATE POLICY exact_team_insert ON public."mailbox_connection_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_credentials',to_jsonb(mailbox_connection_credentials),'insert'));
CREATE POLICY exact_team_update ON public."mailbox_connection_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_credentials',to_jsonb(mailbox_connection_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_credentials',to_jsonb(mailbox_connection_credentials),'update'));
CREATE POLICY exact_team_delete ON public."mailbox_connection_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_credentials',to_jsonb(mailbox_connection_credentials),'delete'));
DROP POLICY exact_team ON public."mailbox_connection_agent_access";
CREATE POLICY exact_team_select ON public."mailbox_connection_agent_access" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_agent_access',to_jsonb(mailbox_connection_agent_access),'select'));
CREATE POLICY exact_team_insert ON public."mailbox_connection_agent_access" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_agent_access',to_jsonb(mailbox_connection_agent_access),'insert'));
CREATE POLICY exact_team_update ON public."mailbox_connection_agent_access" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_agent_access',to_jsonb(mailbox_connection_agent_access),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_agent_access',to_jsonb(mailbox_connection_agent_access),'update'));
CREATE POLICY exact_team_delete ON public."mailbox_connection_agent_access" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('mailbox_connection_agent_access',to_jsonb(mailbox_connection_agent_access),'delete'));
DROP POLICY exact_team ON public."voice_tool_calls";
CREATE POLICY exact_team_select ON public."voice_tool_calls" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_tool_calls',to_jsonb(voice_tool_calls),'select'));
CREATE POLICY exact_team_insert ON public."voice_tool_calls" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_tool_calls',to_jsonb(voice_tool_calls),'insert'));
CREATE POLICY exact_team_update ON public."voice_tool_calls" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_tool_calls',to_jsonb(voice_tool_calls),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_tool_calls',to_jsonb(voice_tool_calls),'update'));
CREATE POLICY exact_team_delete ON public."voice_tool_calls" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('voice_tool_calls',to_jsonb(voice_tool_calls),'delete'));
DROP POLICY exact_team ON public."automatic_membership_rules";
CREATE POLICY exact_team_select ON public."automatic_membership_rules" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('automatic_membership_rules',to_jsonb(automatic_membership_rules),'select'));
CREATE POLICY exact_team_insert ON public."automatic_membership_rules" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('automatic_membership_rules',to_jsonb(automatic_membership_rules),'insert'));
CREATE POLICY exact_team_update ON public."automatic_membership_rules" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('automatic_membership_rules',to_jsonb(automatic_membership_rules),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('automatic_membership_rules',to_jsonb(automatic_membership_rules),'update'));
CREATE POLICY exact_team_delete ON public."automatic_membership_rules" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('automatic_membership_rules',to_jsonb(automatic_membership_rules),'delete'));
DROP POLICY exact_team ON public."agent_authorization_requests";
CREATE POLICY exact_team_select ON public."agent_authorization_requests" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_authorization_requests',to_jsonb(agent_authorization_requests),'select'));
CREATE POLICY exact_team_insert ON public."agent_authorization_requests" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_authorization_requests',to_jsonb(agent_authorization_requests),'insert'));
CREATE POLICY exact_team_update ON public."agent_authorization_requests" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_authorization_requests',to_jsonb(agent_authorization_requests),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_authorization_requests',to_jsonb(agent_authorization_requests),'update'));
CREATE POLICY exact_team_delete ON public."agent_authorization_requests" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_authorization_requests',to_jsonb(agent_authorization_requests),'delete'));
DROP POLICY exact_team ON public."agent_access_credentials";
CREATE POLICY exact_team_select ON public."agent_access_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_access_credentials',to_jsonb(agent_access_credentials),'select'));
CREATE POLICY exact_team_insert ON public."agent_access_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_access_credentials',to_jsonb(agent_access_credentials),'insert'));
CREATE POLICY exact_team_update ON public."agent_access_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_access_credentials',to_jsonb(agent_access_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_access_credentials',to_jsonb(agent_access_credentials),'update'));
CREATE POLICY exact_team_delete ON public."agent_access_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_access_credentials',to_jsonb(agent_access_credentials),'delete'));
DROP POLICY exact_team ON public."local_inference_resources";
CREATE POLICY exact_team_select ON public."local_inference_resources" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_resources',to_jsonb(local_inference_resources),'select'));
CREATE POLICY exact_team_insert ON public."local_inference_resources" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_resources',to_jsonb(local_inference_resources),'insert'));
CREATE POLICY exact_team_update ON public."local_inference_resources" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_resources',to_jsonb(local_inference_resources),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_resources',to_jsonb(local_inference_resources),'update'));
CREATE POLICY exact_team_delete ON public."local_inference_resources" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('local_inference_resources',to_jsonb(local_inference_resources),'delete'));
DROP POLICY exact_team ON public."inference_resource_admissions";
CREATE POLICY exact_team_select ON public."inference_resource_admissions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('inference_resource_admissions',to_jsonb(inference_resource_admissions),'select'));
CREATE POLICY exact_team_insert ON public."inference_resource_admissions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('inference_resource_admissions',to_jsonb(inference_resource_admissions),'insert'));
CREATE POLICY exact_team_update ON public."inference_resource_admissions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('inference_resource_admissions',to_jsonb(inference_resource_admissions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('inference_resource_admissions',to_jsonb(inference_resource_admissions),'update'));
CREATE POLICY exact_team_delete ON public."inference_resource_admissions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('inference_resource_admissions',to_jsonb(inference_resource_admissions),'delete'));
DROP POLICY exact_team ON public."task_sets";
CREATE POLICY exact_team_select ON public."task_sets" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_sets',to_jsonb(task_sets),'select'));
CREATE POLICY exact_team_insert ON public."task_sets" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_sets',to_jsonb(task_sets),'insert'));
CREATE POLICY exact_team_update ON public."task_sets" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_sets',to_jsonb(task_sets),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_sets',to_jsonb(task_sets),'update'));
CREATE POLICY exact_team_delete ON public."task_sets" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_sets',to_jsonb(task_sets),'delete'));
DROP POLICY exact_team ON public."task_set_items";
CREATE POLICY exact_team_select ON public."task_set_items" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_items',to_jsonb(task_set_items),'select'));
CREATE POLICY exact_team_insert ON public."task_set_items" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_items',to_jsonb(task_set_items),'insert'));
CREATE POLICY exact_team_update ON public."task_set_items" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_items',to_jsonb(task_set_items),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_items',to_jsonb(task_set_items),'update'));
CREATE POLICY exact_team_delete ON public."task_set_items" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_items',to_jsonb(task_set_items),'delete'));
DROP POLICY exact_team ON public."task_set_attempts";
CREATE POLICY exact_team_select ON public."task_set_attempts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_attempts',to_jsonb(task_set_attempts),'select'));
CREATE POLICY exact_team_insert ON public."task_set_attempts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_attempts',to_jsonb(task_set_attempts),'insert'));
CREATE POLICY exact_team_update ON public."task_set_attempts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_attempts',to_jsonb(task_set_attempts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_attempts',to_jsonb(task_set_attempts),'update'));
CREATE POLICY exact_team_delete ON public."task_set_attempts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_attempts',to_jsonb(task_set_attempts),'delete'));
DROP POLICY exact_team ON public."task_set_item_revisions";
CREATE POLICY exact_team_select ON public."task_set_item_revisions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_item_revisions',to_jsonb(task_set_item_revisions),'select'));
CREATE POLICY exact_team_insert ON public."task_set_item_revisions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_item_revisions',to_jsonb(task_set_item_revisions),'insert'));
CREATE POLICY exact_team_update ON public."task_set_item_revisions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_item_revisions',to_jsonb(task_set_item_revisions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_item_revisions',to_jsonb(task_set_item_revisions),'update'));
CREATE POLICY exact_team_delete ON public."task_set_item_revisions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_item_revisions',to_jsonb(task_set_item_revisions),'delete'));
DROP POLICY exact_team ON public."task_set_steps";
CREATE POLICY exact_team_select ON public."task_set_steps" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_steps',to_jsonb(task_set_steps),'select'));
CREATE POLICY exact_team_insert ON public."task_set_steps" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_steps',to_jsonb(task_set_steps),'insert'));
CREATE POLICY exact_team_update ON public."task_set_steps" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_steps',to_jsonb(task_set_steps),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_steps',to_jsonb(task_set_steps),'update'));
CREATE POLICY exact_team_delete ON public."task_set_steps" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('task_set_steps',to_jsonb(task_set_steps),'delete'));
DROP POLICY exact_team ON public."agent_conversation_suggestions";
CREATE POLICY exact_team_select ON public."agent_conversation_suggestions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_conversation_suggestions',to_jsonb(agent_conversation_suggestions),'select'));
CREATE POLICY exact_team_insert ON public."agent_conversation_suggestions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_conversation_suggestions',to_jsonb(agent_conversation_suggestions),'insert'));
CREATE POLICY exact_team_update ON public."agent_conversation_suggestions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_conversation_suggestions',to_jsonb(agent_conversation_suggestions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_conversation_suggestions',to_jsonb(agent_conversation_suggestions),'update'));
CREATE POLICY exact_team_delete ON public."agent_conversation_suggestions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('agent_conversation_suggestions',to_jsonb(agent_conversation_suggestions),'delete'));
DROP POLICY exact_team ON public."comms_endpoints";
CREATE POLICY exact_team_select ON public."comms_endpoints" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoints',to_jsonb(comms_endpoints),'select'));
CREATE POLICY exact_team_insert ON public."comms_endpoints" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoints',to_jsonb(comms_endpoints),'insert'));
CREATE POLICY exact_team_update ON public."comms_endpoints" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoints',to_jsonb(comms_endpoints),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoints',to_jsonb(comms_endpoints),'update'));
CREATE POLICY exact_team_delete ON public."comms_endpoints" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoints',to_jsonb(comms_endpoints),'delete'));
DROP POLICY exact_team ON public."comms_endpoint_grants";
CREATE POLICY exact_team_select ON public."comms_endpoint_grants" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_grants',to_jsonb(comms_endpoint_grants),'select'));
CREATE POLICY exact_team_insert ON public."comms_endpoint_grants" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_grants',to_jsonb(comms_endpoint_grants),'insert'));
CREATE POLICY exact_team_update ON public."comms_endpoint_grants" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_grants',to_jsonb(comms_endpoint_grants),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_grants',to_jsonb(comms_endpoint_grants),'update'));
CREATE POLICY exact_team_delete ON public."comms_endpoint_grants" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_grants',to_jsonb(comms_endpoint_grants),'delete'));
DROP POLICY exact_team ON public."comms_streams";
CREATE POLICY exact_team_select ON public."comms_streams" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_streams',to_jsonb(comms_streams),'select'));
CREATE POLICY exact_team_insert ON public."comms_streams" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_streams',to_jsonb(comms_streams),'insert'));
CREATE POLICY exact_team_update ON public."comms_streams" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_streams',to_jsonb(comms_streams),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_streams',to_jsonb(comms_streams),'update'));
CREATE POLICY exact_team_delete ON public."comms_streams" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_streams',to_jsonb(comms_streams),'delete'));
DROP POLICY exact_team ON public."comms_conversations";
CREATE POLICY exact_team_select ON public."comms_conversations" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversations',to_jsonb(comms_conversations),'select'));
CREATE POLICY exact_team_insert ON public."comms_conversations" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversations',to_jsonb(comms_conversations),'insert'));
CREATE POLICY exact_team_update ON public."comms_conversations" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversations',to_jsonb(comms_conversations),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversations',to_jsonb(comms_conversations),'update'));
CREATE POLICY exact_team_delete ON public."comms_conversations" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversations',to_jsonb(comms_conversations),'delete'));
DROP POLICY exact_team ON public."comms_conversation_streams";
CREATE POLICY exact_team_select ON public."comms_conversation_streams" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversation_streams',to_jsonb(comms_conversation_streams),'select'));
CREATE POLICY exact_team_insert ON public."comms_conversation_streams" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversation_streams',to_jsonb(comms_conversation_streams),'insert'));
CREATE POLICY exact_team_update ON public."comms_conversation_streams" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversation_streams',to_jsonb(comms_conversation_streams),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversation_streams',to_jsonb(comms_conversation_streams),'update'));
CREATE POLICY exact_team_delete ON public."comms_conversation_streams" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_conversation_streams',to_jsonb(comms_conversation_streams),'delete'));
DROP POLICY exact_team ON public."comms_messages";
CREATE POLICY exact_team_select ON public."comms_messages" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_messages',to_jsonb(comms_messages),'select'));
CREATE POLICY exact_team_insert ON public."comms_messages" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_messages',to_jsonb(comms_messages),'insert'));
CREATE POLICY exact_team_update ON public."comms_messages" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_messages',to_jsonb(comms_messages),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_messages',to_jsonb(comms_messages),'update'));
CREATE POLICY exact_team_delete ON public."comms_messages" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_messages',to_jsonb(comms_messages),'delete'));
DROP POLICY exact_team ON public."comms_activities";
CREATE POLICY exact_team_select ON public."comms_activities" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_activities',to_jsonb(comms_activities),'select'));
CREATE POLICY exact_team_insert ON public."comms_activities" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_activities',to_jsonb(comms_activities),'insert'));
CREATE POLICY exact_team_update ON public."comms_activities" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_activities',to_jsonb(comms_activities),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_activities',to_jsonb(comms_activities),'update'));
CREATE POLICY exact_team_delete ON public."comms_activities" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_activities',to_jsonb(comms_activities),'delete'));
DROP POLICY exact_team ON public."comms_meta_page_connections";
CREATE POLICY exact_team_select ON public."comms_meta_page_connections" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_connections',to_jsonb(comms_meta_page_connections),'select'));
CREATE POLICY exact_team_insert ON public."comms_meta_page_connections" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_connections',to_jsonb(comms_meta_page_connections),'insert'));
CREATE POLICY exact_team_update ON public."comms_meta_page_connections" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_connections',to_jsonb(comms_meta_page_connections),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_connections',to_jsonb(comms_meta_page_connections),'update'));
CREATE POLICY exact_team_delete ON public."comms_meta_page_connections" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_connections',to_jsonb(comms_meta_page_connections),'delete'));
DROP POLICY exact_team ON public."comms_meta_page_credentials";
CREATE POLICY exact_team_select ON public."comms_meta_page_credentials" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_credentials',to_jsonb(comms_meta_page_credentials),'select'));
CREATE POLICY exact_team_insert ON public."comms_meta_page_credentials" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_credentials',to_jsonb(comms_meta_page_credentials),'insert'));
CREATE POLICY exact_team_update ON public."comms_meta_page_credentials" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_credentials',to_jsonb(comms_meta_page_credentials),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_credentials',to_jsonb(comms_meta_page_credentials),'update'));
CREATE POLICY exact_team_delete ON public."comms_meta_page_credentials" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_page_credentials',to_jsonb(comms_meta_page_credentials),'delete'));
DROP POLICY exact_team ON public."comms_meta_comments";
CREATE POLICY exact_team_select ON public."comms_meta_comments" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_comments',to_jsonb(comms_meta_comments),'select'));
CREATE POLICY exact_team_insert ON public."comms_meta_comments" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_comments',to_jsonb(comms_meta_comments),'insert'));
CREATE POLICY exact_team_update ON public."comms_meta_comments" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_comments',to_jsonb(comms_meta_comments),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_comments',to_jsonb(comms_meta_comments),'update'));
CREATE POLICY exact_team_delete ON public."comms_meta_comments" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_comments',to_jsonb(comms_meta_comments),'delete'));
DROP POLICY exact_team ON public."comms_meta_connect_sessions";
CREATE POLICY exact_team_select ON public."comms_meta_connect_sessions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_connect_sessions',to_jsonb(comms_meta_connect_sessions),'select'));
CREATE POLICY exact_team_insert ON public."comms_meta_connect_sessions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_connect_sessions',to_jsonb(comms_meta_connect_sessions),'insert'));
CREATE POLICY exact_team_update ON public."comms_meta_connect_sessions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_connect_sessions',to_jsonb(comms_meta_connect_sessions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_connect_sessions',to_jsonb(comms_meta_connect_sessions),'update'));
CREATE POLICY exact_team_delete ON public."comms_meta_connect_sessions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_meta_connect_sessions',to_jsonb(comms_meta_connect_sessions),'delete'));
DROP POLICY exact_team ON public."comms_endpoint_agent_access";
CREATE POLICY exact_team_select ON public."comms_endpoint_agent_access" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_agent_access',to_jsonb(comms_endpoint_agent_access),'select'));
CREATE POLICY exact_team_insert ON public."comms_endpoint_agent_access" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_agent_access',to_jsonb(comms_endpoint_agent_access),'insert'));
CREATE POLICY exact_team_update ON public."comms_endpoint_agent_access" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_agent_access',to_jsonb(comms_endpoint_agent_access),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_agent_access',to_jsonb(comms_endpoint_agent_access),'update'));
CREATE POLICY exact_team_delete ON public."comms_endpoint_agent_access" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_endpoint_agent_access',to_jsonb(comms_endpoint_agent_access),'delete'));
DROP POLICY exact_team ON public."comms_crm_authorities";
CREATE POLICY exact_team_select ON public."comms_crm_authorities" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_crm_authorities',to_jsonb(comms_crm_authorities),'select'));
CREATE POLICY exact_team_insert ON public."comms_crm_authorities" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_crm_authorities',to_jsonb(comms_crm_authorities),'insert'));
CREATE POLICY exact_team_update ON public."comms_crm_authorities" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_crm_authorities',to_jsonb(comms_crm_authorities),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_crm_authorities',to_jsonb(comms_crm_authorities),'update'));
CREATE POLICY exact_team_delete ON public."comms_crm_authorities" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_crm_authorities',to_jsonb(comms_crm_authorities),'delete'));
DROP POLICY exact_team ON public."comms_contacts";
CREATE POLICY exact_team_select ON public."comms_contacts" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contacts',to_jsonb(comms_contacts),'select'));
CREATE POLICY exact_team_insert ON public."comms_contacts" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contacts',to_jsonb(comms_contacts),'insert'));
CREATE POLICY exact_team_update ON public."comms_contacts" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contacts',to_jsonb(comms_contacts),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contacts',to_jsonb(comms_contacts),'update'));
CREATE POLICY exact_team_delete ON public."comms_contacts" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contacts',to_jsonb(comms_contacts),'delete'));
DROP POLICY exact_team ON public."comms_contact_identities";
CREATE POLICY exact_team_select ON public."comms_contact_identities" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_identities',to_jsonb(comms_contact_identities),'select'));
CREATE POLICY exact_team_insert ON public."comms_contact_identities" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_identities',to_jsonb(comms_contact_identities),'insert'));
CREATE POLICY exact_team_update ON public."comms_contact_identities" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_identities',to_jsonb(comms_contact_identities),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_identities',to_jsonb(comms_contact_identities),'update'));
CREATE POLICY exact_team_delete ON public."comms_contact_identities" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_identities',to_jsonb(comms_contact_identities),'delete'));
DROP POLICY exact_team ON public."comms_contact_name_embeddings";
CREATE POLICY exact_team_select ON public."comms_contact_name_embeddings" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_name_embeddings',to_jsonb(comms_contact_name_embeddings),'select'));
CREATE POLICY exact_team_insert ON public."comms_contact_name_embeddings" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_name_embeddings',to_jsonb(comms_contact_name_embeddings),'insert'));
CREATE POLICY exact_team_update ON public."comms_contact_name_embeddings" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_name_embeddings',to_jsonb(comms_contact_name_embeddings),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_name_embeddings',to_jsonb(comms_contact_name_embeddings),'update'));
CREATE POLICY exact_team_delete ON public."comms_contact_name_embeddings" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_name_embeddings',to_jsonb(comms_contact_name_embeddings),'delete'));
DROP POLICY exact_team ON public."comms_contact_record_links";
CREATE POLICY exact_team_select ON public."comms_contact_record_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_record_links',to_jsonb(comms_contact_record_links),'select'));
CREATE POLICY exact_team_insert ON public."comms_contact_record_links" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_record_links',to_jsonb(comms_contact_record_links),'insert'));
CREATE POLICY exact_team_update ON public."comms_contact_record_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_record_links',to_jsonb(comms_contact_record_links),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_record_links',to_jsonb(comms_contact_record_links),'update'));
CREATE POLICY exact_team_delete ON public."comms_contact_record_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_record_links',to_jsonb(comms_contact_record_links),'delete'));
DROP POLICY exact_team ON public."comms_contact_suggestions";
CREATE POLICY exact_team_select ON public."comms_contact_suggestions" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_suggestions',to_jsonb(comms_contact_suggestions),'select'));
CREATE POLICY exact_team_insert ON public."comms_contact_suggestions" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_suggestions',to_jsonb(comms_contact_suggestions),'insert'));
CREATE POLICY exact_team_update ON public."comms_contact_suggestions" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_suggestions',to_jsonb(comms_contact_suggestions),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_suggestions',to_jsonb(comms_contact_suggestions),'update'));
CREATE POLICY exact_team_delete ON public."comms_contact_suggestions" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_suggestions',to_jsonb(comms_contact_suggestions),'delete'));
DROP POLICY exact_team ON public."comms_contact_judgements";
CREATE POLICY exact_team_select ON public."comms_contact_judgements" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_judgements',to_jsonb(comms_contact_judgements),'select'));
CREATE POLICY exact_team_insert ON public."comms_contact_judgements" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_judgements',to_jsonb(comms_contact_judgements),'insert'));
CREATE POLICY exact_team_update ON public."comms_contact_judgements" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_judgements',to_jsonb(comms_contact_judgements),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_judgements',to_jsonb(comms_contact_judgements),'update'));
CREATE POLICY exact_team_delete ON public."comms_contact_judgements" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_judgements',to_jsonb(comms_contact_judgements),'delete'));
DROP POLICY exact_team ON public."comms_contact_merges";
CREATE POLICY exact_team_select ON public."comms_contact_merges" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_merges',to_jsonb(comms_contact_merges),'select'));
CREATE POLICY exact_team_insert ON public."comms_contact_merges" FOR INSERT TO nessie_runtime  WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_merges',to_jsonb(comms_contact_merges),'insert'));
CREATE POLICY exact_team_update ON public."comms_contact_merges" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_merges',to_jsonb(comms_contact_merges),'update')) WITH CHECK(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_merges',to_jsonb(comms_contact_merges),'update'));
CREATE POLICY exact_team_delete ON public."comms_contact_merges" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND "organization_id"=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND "team_id"=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.scope_row_permitted('comms_contact_merges',to_jsonb(comms_contact_merges),'delete'));
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('verified_team_frame','scope_row_permitted','sweep_row_permitted');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('verified_scope','scope_authority_active') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['product_account_links','product_team_enablements','product_integration_runs','projects','task_field_definitions','boards','board_share_publications','board_shared_fields','board_shared_iterations','board_shared_resources','board_watchers','board_watch_notifications','board_columns','task_board_placements','board_source_connections','board_source_connection_credentials','board_source_oauth_states','board_sources','task_external_links','task_labels','task_types','task_label_links','task_comments','task_external_assets','board_source_identity_links','iterations','project_members','team_inference_model_availability','channels','channel_members','threads','thread_read_states','message_conversation_read_states','user_alerts','announcement_deliveries','thread_stream_events','realtime_events','user_presence','user_push_surface_presence','user_statuses','user_status_schedules','user_status_rules','messages','message_embeddings','message_basis_scopes','run_checkpoint_disclosure_sources','thought_disclosure_sources','message_disclosure_sources','disclosure_grants','scope_disclosure_grants','run_basis_scopes','message_thread_follows','message_reactions','favorites','agents','agent_specialists','agent_specialist_graph_revisions','agent_delegations','outcome_jobs','outcome_job_setup_revisions','outcome_job_specialists','outcome_job_configured_agents','outcome_job_access_blocks','outcome_job_artifacts','inference_providers','inference_credential_bindings','inference_models','inference_routing_profiles','inference_routing_profile_revisions','agent_bindings','runs','agent_cards','agent_app_connection_requests','agent_handoff_requests','run_checkpoints','run_tool_effects','run_document_sessions','run_document_chunks','run_thinking_chunks','run_thread_pending_messages','agent_triggers','agent_trigger_deliveries','agent_trigger_subject_threads','agent_ticket_work','agent_reminders','plans','agent_todo_templates','agent_todos','agent_todo_steps','plan_steps','agent_mailbox_messages','workflow_templates','workflow_installations','workflow_state_entries','workflow_runs','workflow_step_runs','execution_environment_templates','execution_environment_instances','execution_leases','execution_usage_ledger','resource_locks','tool_registry_entries','mcp_catalog_entries','mcp_server_health','mcp_server_instances','mcp_server_credential_overrides','tool_bundles','tool_grants','temporary_context_sessions','tasks','task_embeddings','task_checklists','task_checklist_steps','task_events','tool_calls','queue_jobs','executors','executor_team_access','executor_project_access','executor_host_sessions','executor_host_session_shares','executor_pairing_codes','executor_enrollments','executor_capability_revisions','executor_private_assignments','executor_agent_operation_grants','executor_sessions','executor_bindings','executor_conversation_leases','executor_coding_session_close_requests','executor_availability_candidates','executor_standing_policies','executor_standing_policy_executors','executor_standing_policy_daily_spend','executor_commands','executor_continuations','executor_daemon_challenges','policy_rules','policy_bindings','approval_requests','audit_logs','token_ledger_events','budgets','budget_alerts','budget_reservations','model_pricing_profiles','connector_usage_events','storage_usage_events','thoughts','knowledge_spaces','knowledge_space_members','knowledge_pages','spreadsheet_heads','spreadsheet_op_batches','knowledge_page_shares','knowledge_page_versions','knowledge_document_evidence','agent_core_documents','personal_agent_core_overlays','run_core_document_snapshots','agent_core_document_migrations','knowledge_page_version_basis_scopes','knowledge_page_version_disclosure_sources','knowledge_page_chunks','knowledge_page_links','page_labels','knowledge_page_annotations','knowledge_page_annotation_reactions','thought_reasonings','thought_links','thought_audit_logs','thought_recalls','calls','call_invites','call_participants','mcp_oauth_secret','secrets','secret_grants','product_webhook_secrets','mcp_oauth_states','mcp_oauth_clients','attachments','feedback','push_deliveries','push_send_claims','comms_connections','gmail_draft_actions','send_authorization_grants','comms_connection_credentials','comms_oauth_states','comms_resources','comms_sync_jobs','comms_events','comms_subscriptions','dashboards','dashboard_data_sources','dashboard_datasets','dashboard_source_materials','dashboard_widgets','dashboard_widget_snapshots','dashboard_versions','dashboard_deltas','dashboard_grants','dashboard_embed_placements','agent_mailboxes','email_domains','email_conversations','email_messages','voice_device_credentials','voice_sessions','model_subscriptions','model_subscription_credentials','model_subscription_vault_tombstones','model_subscription_auth_states','scoped_settings','local_inference_hosts','local_inference_host_sequences','agent_local_inference_bindings','local_inference_challenges','local_inference_attempts','local_inference_frames','cloud_browser_connections','cloud_browser_sessions','browser_personal_access_grants','browser_cookie_imports','agent_browsers','agent_browser_tabs','agent_browser_logins','mailbox_connections','mailbox_send_actions','mailbox_connection_credentials','mailbox_connection_agent_access','voice_tool_calls','automatic_membership_rules','agent_authorization_requests','agent_access_credentials','local_inference_resources','inference_resource_admissions','task_sets','task_set_items','task_set_attempts','task_set_item_revisions','task_set_steps','agent_conversation_suggestions','comms_endpoints','comms_endpoint_grants','comms_streams','comms_conversations','comms_conversation_streams','comms_messages','comms_activities','comms_meta_page_connections','comms_meta_page_credentials','comms_meta_comments','comms_meta_connect_sessions','comms_endpoint_agent_access','comms_crm_authorities','comms_contacts','comms_contact_identities','comms_contact_name_embeddings','comms_contact_record_links','comms_contact_suggestions','comms_contact_judgements','comms_contact_merges']);
