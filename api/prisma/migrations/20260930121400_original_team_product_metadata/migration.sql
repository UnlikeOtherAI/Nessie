-- Team rows are private identity metadata. Serving code receives only this
-- original-source product projection; labels and hosted profiles remain UOA-owned.
CREATE OR REPLACE FUNCTION security.auth_live_team_control() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $authority$
DECLARE control jsonb := security.current_control(); original jsonb; binding jsonb;
BEGIN
 IF control IS NULL OR control->>'operation' NOT IN ('auth_resolve_directory_subjects',
   'auth_get_local_directory_profile','auth_get_directory_binding','auth_read_current_team_product_metadata') THEN
  RETURN NULL; END IF;
 IF control->>'kind'='interactive_session' THEN
  original := security.inspect_current_session();
  IF original IS NULL THEN RETURN NULL; END IF;
  binding := security.session_source_metadata(original);
 ELSIF control->>'kind'='credential_authority' THEN
  original := jsonb_build_object('authorityKind',control->>'issuerId','principalKind','user',
   'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion',
   'organizationId',control->>'organizationId','teamId',control->>'teamId',
   'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
   'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId');
  binding := security.credential_source_metadata(original);
 ELSIF control->>'kind' IN ('job_receipt','sweep_receipt') THEN
  IF to_regprocedure('security.claim_control_source_metadata(jsonb)') IS NULL THEN RETURN NULL; END IF;
  original := security.claim_control_source_metadata(control);
  IF original IS NULL OR original->>'principalKind'<>'user' THEN RETURN NULL; END IF;
  binding := jsonb_build_object('principal_id',original->>'principalId','subject_version',original->>'subjectVersion',
   'organization_id',original->>'organizationId','team_id',original->>'teamId',
   'external_org_id',original->>'externalOrganizationId','external_team_id',original->>'externalTeamId',
   'uoa_subject',original->>'uoaSubject','uoa_token_version',original->>'uoaTokenVersion');
 ELSE RETURN NULL;
 END IF;
 IF binding IS NULL OR binding->>'principal_id' IS DISTINCT FROM control->>'principalId'
  OR binding->>'subject_version' IS DISTINCT FROM control->>'subjectVersion'
  OR binding->>'organization_id' IS DISTINCT FROM control->>'organizationId'
  OR binding->>'team_id' IS DISTINCT FROM control->>'teamId'
  OR binding->>'external_org_id' IS DISTINCT FROM control->>'externalOrganizationId'
  OR binding->>'external_team_id' IS DISTINCT FROM control->>'externalTeamId'
  OR binding->>'uoa_subject' IS DISTINCT FROM control->>'uoaSubject'
  OR binding->>'uoa_token_version' IS DISTINCT FROM control->>'uoaTokenVersion' THEN RETURN NULL; END IF;
 RETURN binding;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $authority$;

CREATE FUNCTION security.auth_read_current_team_product_metadata(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $team$
DECLARE control jsonb := security.require_control(input,'auth_read_current_team_product_metadata','nessie_auth_control');
 binding jsonb; result jsonb;
BEGIN
 IF input-'_controlAssertion'<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Original Team metadata input refused' USING ERRCODE='42501'; END IF;
 binding := security.auth_live_team_control();
 IF binding IS NULL THEN RAISE EXCEPTION 'Original Team metadata authority refused' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('id',t.id,'organizationId',t.organization_id,
   'createdAt',to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'callProvider',t.call_provider) INTO result FROM public.teams t
  WHERE t.id=(binding->>'team_id')::uuid AND t.organization_id=(binding->>'organization_id')::uuid
   AND NOT t.system_managed
   AND t.external_org_id IS NOT DISTINCT FROM binding->>'external_org_id'
   AND t.external_team_id IS NOT DISTINCT FROM binding->>'external_team_id';
 IF result IS NULL OR security.auth_live_team_control() IS NULL THEN
  RAISE EXCEPTION 'Original Team metadata unavailable' USING ERRCODE='42501'; END IF;
 RETURN result;
END $team$;
ALTER FUNCTION security.auth_read_current_team_product_metadata(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_read_current_team_product_metadata(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_read_current_team_product_metadata(jsonb) TO nessie_auth_control;

-- Own local profiles are an explicit no-IdP operation, never a hosted fallback.
ALTER FUNCTION security.auth_get_local_directory_profile(jsonb) RENAME TO auth_get_original_local_directory_profile;
REVOKE EXECUTE ON FUNCTION security.auth_get_original_local_directory_profile(jsonb) FROM nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_get_original_local_directory_profile'
 WHERE schema_name='security' AND object_kind='function'
  AND object_name='auth_get_local_directory_profile' AND signature='3802';
GRANT SELECT(preferences,avatar_url,avatar_attachment_id,pronouns) ON public.users TO nessie_auth_broker_owner;
CREATE FUNCTION security.auth_get_local_directory_profile(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $profile$
DECLARE control jsonb; binding jsonb; result jsonb;
BEGIN
 IF input->>'purpose' IS DISTINCT FROM 'own_local_profile' THEN
  RETURN security.auth_get_original_local_directory_profile(input); END IF;
 control := security.require_control(input,'auth_get_local_directory_profile','nessie_auth_control');
 IF input-'_controlAssertion'-'purpose'<>'{}'::jsonb OR control->>'kind' IS DISTINCT FROM 'interactive_session'
  OR NOT security.local_identity_enabled() THEN
  RAISE EXCEPTION 'Own local profile input refused' USING ERRCODE='42501'; END IF;
 binding := security.auth_live_team_control();
 IF binding IS NULL OR binding->>'uoa_subject' IS NOT NULL OR binding->>'external_org_id' IS NOT NULL
  OR security.local_current_roles() IS NULL THEN
  RAISE EXCEPTION 'Own local profile authority refused' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('id',u.id,'email',u.email,'displayName',u.display_name,
   'preferences',COALESCE(u.preferences,'{}'::jsonb)-'starred','avatarUrl',u.avatar_url,
   'avatarAttachmentId',u.avatar_attachment_id,'pronouns',u.pronouns) INTO result FROM public.users u
  WHERE u.id=(binding->>'principal_id')::uuid AND u.uoa_sub IS NULL;
 IF result IS NULL OR security.auth_live_team_control() IS NULL THEN
  RAISE EXCEPTION 'Own local profile unavailable' USING ERRCODE='42501'; END IF;
 RETURN result;
END $profile$;
ALTER FUNCTION security.auth_get_local_directory_profile(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_local_directory_profile(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_local_directory_profile(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('auth_live_team_control','auth_read_current_team_product_metadata',
   'auth_get_original_local_directory_profile','auth_get_local_directory_profile')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
  SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['users']);
