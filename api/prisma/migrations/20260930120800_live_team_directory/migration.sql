-- Stable subject references are the only durable UOA directory projection.
-- Local profiles are readable solely in the installed deliberate no-IdP mode.
CREATE FUNCTION security.auth_live_team_control() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $authority$
DECLARE control jsonb := security.current_control(); original jsonb; binding jsonb;
BEGIN
 IF control IS NULL OR control->>'operation' NOT IN ('auth_resolve_directory_subjects',
   'auth_get_local_directory_profile','auth_get_directory_binding') THEN RETURN NULL; END IF;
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
ALTER FUNCTION security.auth_live_team_control() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_live_team_control() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_live_team_control() TO nessie_auth_broker_owner;

GRANT INSERT(id,uoa_sub,updated_at) ON public.users TO nessie_auth_broker_owner;
CREATE POLICY fixed_stable_directory_reference ON public.users FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_resolve_directory_subjects'
  AND security.current_control()->>'uoaSubject' IS NOT NULL AND uoa_sub IS NOT NULL);
CREATE POLICY fixed_stable_directory_reference_insert ON public.users FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_resolve_directory_subjects'
  AND security.current_control()->>'uoaSubject' IS NOT NULL AND uoa_sub IS NOT NULL
  AND email IS NULL AND display_name IS NULL AND password_hash IS NULL AND avatar_url IS NULL
  AND avatar_attachment_id IS NULL AND local_avatar_asset_id IS NULL AND pronouns IS NULL AND preferences IS NULL
  AND NOT super_admin AND token_version=0);

CREATE FUNCTION security.auth_resolve_directory_subjects(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $references$
DECLARE control jsonb := security.require_control(input,'auth_resolve_directory_subjects','nessie_auth_control');
 binding jsonb; subject text; user_id uuid; result jsonb := '[]'::jsonb;
BEGIN
 IF input-'_controlAssertion'-ARRAY['purpose','subjects']<>'{}'::jsonb
  OR input->>'purpose' IS DISTINCT FROM 'live_team_roster' OR jsonb_typeof(input->'subjects') IS DISTINCT FROM 'array'
  OR jsonb_array_length(input->'subjects')>100
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'subjects') s
   WHERE jsonb_typeof(s)<>'string' OR length(s#>>'{}') NOT BETWEEN 1 AND 200) THEN
  RAISE EXCEPTION 'Directory reference input refused' USING ERRCODE='42501'; END IF;
 binding := security.auth_live_team_control();
 IF binding IS NULL OR binding->>'uoa_subject' IS NULL THEN
  RAISE EXCEPTION 'Live team directory authority refused' USING ERRCODE='42501'; END IF;
 FOR subject IN SELECT DISTINCT value FROM jsonb_array_elements_text(input->'subjects') ORDER BY value LOOP
  INSERT INTO public.users(id,uoa_sub,updated_at) VALUES(gen_random_uuid(),subject,statement_timestamp())
   ON CONFLICT(uoa_sub) DO NOTHING;
  SELECT u.id INTO user_id FROM public.users u WHERE u.uoa_sub=subject;
  IF user_id IS NULL THEN RAISE EXCEPTION 'Stable directory reference unavailable' USING ERRCODE='42501'; END IF;
  result := result || jsonb_build_array(jsonb_build_object('userId',user_id,'uoaSubject',subject));
 END LOOP;
 RETURN jsonb_build_object('subjects',result);
END $references$;
ALTER FUNCTION security.auth_resolve_directory_subjects(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_resolve_directory_subjects(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_resolve_directory_subjects(jsonb) TO nessie_auth_control;

GRANT SELECT(display_name,email) ON public.users TO nessie_auth_broker_owner;
GRANT SELECT(team_id,user_id,role) ON public.team_members TO nessie_auth_broker_owner;
GRANT SELECT(organization_id,user_id,role,deactivated_at) ON public.organization_members TO nessie_auth_broker_owner;
GRANT SELECT(name) ON public.teams TO nessie_auth_broker_owner;
CREATE POLICY fixed_local_team_members ON public.team_members FOR SELECT TO nessie_auth_broker_owner
 USING(security.local_identity_enabled() AND security.current_control()->>'operation'='auth_get_local_directory_profile'
  AND team_id::text=security.current_control()->>'teamId');
CREATE POLICY fixed_local_org_members ON public.organization_members FOR SELECT TO nessie_auth_broker_owner
 USING(security.local_identity_enabled() AND security.current_control()->>'operation'='auth_get_local_directory_profile'
  AND organization_id::text=security.current_control()->>'organizationId');
CREATE POLICY fixed_local_team_profiles ON public.users FOR SELECT TO nessie_auth_broker_owner
 USING(security.local_identity_enabled() AND uoa_sub IS NULL
  AND security.current_control()->>'operation'='auth_get_local_directory_profile'
  AND EXISTS(SELECT 1 FROM public.team_members m WHERE m.user_id=users.id
    AND m.team_id::text=security.current_control()->>'teamId'));

CREATE FUNCTION security.auth_get_local_directory_profile(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $local$
DECLARE control jsonb := security.require_control(input,'auth_get_local_directory_profile','nessie_auth_control');
 binding jsonb; roles jsonb; result jsonb; name text;
BEGIN
 IF input-'_controlAssertion'-'purpose'<>'{}'::jsonb
  OR jsonb_typeof(input->'purpose') IS DISTINCT FROM 'string'
  OR input->>'purpose' NOT IN ('current_team_roster','current_team_descriptor') THEN
  RAISE EXCEPTION 'Local directory input refused' USING ERRCODE='42501'; END IF;
 binding := security.auth_live_team_control();
 roles := security.local_current_roles();
 IF binding IS NULL OR binding->>'uoa_subject' IS NOT NULL OR binding->>'external_org_id' IS NOT NULL
  OR NOT security.local_identity_enabled() OR roles IS NULL THEN
  RAISE EXCEPTION 'Deliberate local directory authority required' USING ERRCODE='42501'; END IF;
 IF input->>'purpose'='current_team_descriptor' THEN
  SELECT COALESCE(NULLIF(t.name,''),'Team') INTO name FROM public.teams t
   WHERE t.id=(control->>'teamId')::uuid AND t.organization_id=(control->>'organizationId')::uuid
    AND t.external_org_id IS NULL AND t.external_team_id IS NULL AND NOT t.system_managed;
  IF name IS NULL THEN RAISE EXCEPTION 'Local team descriptor unavailable' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('name',name);
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('userId',r.user_id,'displayName',r.display_name,
  'teamRole',r.team_role,'organizationRole',r.organization_role,'email',r.email)),'[]'::jsonb) INTO result
 FROM (SELECT u.id AS user_id,COALESCE(NULLIF(u.display_name,''),'Member') AS display_name,
   m.role::text AS team_role,o.role::text AS organization_role,
   CASE WHEN roles->>'organizationRole' IN ('owner','admin') THEN u.email END AS email
  FROM public.team_members m JOIN public.users u ON u.id=m.user_id AND u.uoa_sub IS NULL
   JOIN public.organization_members o ON o.user_id=u.id AND o.organization_id=(control->>'organizationId')::uuid
    AND o.deactivated_at IS NULL
  WHERE m.team_id=(control->>'teamId')::uuid ORDER BY u.id LIMIT 10001) r;
 IF jsonb_array_length(result)>10000 THEN RAISE EXCEPTION 'Local roster exceeds its bound' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('members',result);
END $local$;
ALTER FUNCTION security.auth_get_local_directory_profile(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_local_directory_profile(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_local_directory_profile(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_get_directory_binding(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $binding$
DECLARE control jsonb := security.require_control(input,'auth_get_directory_binding','nessie_auth_control'); binding jsonb;
BEGIN
 IF input-'_controlAssertion'<>'{}'::jsonb THEN RAISE EXCEPTION 'Directory binding input refused' USING ERRCODE='42501'; END IF;
 binding := security.auth_live_team_control();
 IF binding IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('organizationId',binding->>'organization_id','teamId',binding->>'team_id',
  'principalId',binding->>'principal_id','externalOrganizationId',binding->>'external_org_id',
  'externalTeamId',binding->>'external_team_id','uoaSubject',binding->>'uoa_subject');
END $binding$;
ALTER FUNCTION security.auth_get_directory_binding(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_directory_binding(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_directory_binding(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('auth_live_team_control','auth_resolve_directory_subjects','auth_get_local_directory_profile','auth_get_directory_binding');
SELECT security.record_table_contracts('public',ARRAY['users','teams','team_members','organization_members']);
