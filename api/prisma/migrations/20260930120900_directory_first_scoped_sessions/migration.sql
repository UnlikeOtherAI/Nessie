-- Preadmission creates only stable directory bindings and session authority.
-- Product roots are created later by an ordinary signed exact-Team transaction.
CREATE TABLE security.uoa_binding_intents (
 id uuid PRIMARY KEY, fence text NOT NULL CHECK(fence~'^[0-9a-f]{64}$'),
 principal_id uuid NOT NULL REFERENCES public.users(id), subject_version bigint NOT NULL,
 organization_id uuid NOT NULL, team_id uuid NOT NULL,
 external_org_id text NOT NULL, external_team_id text NOT NULL, uoa_subject text NOT NULL,
 uoa_token_version bigint NOT NULL, provider_id text NOT NULL,
 issuer_expires_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, session_id uuid,
 FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id)
);
ALTER TABLE security.uoa_binding_intents OWNER TO nessie_data_owner;
ALTER TABLE security.uoa_binding_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.uoa_binding_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.uoa_binding_intents FROM PUBLIC;
GRANT SELECT,INSERT ON security.uoa_binding_intents TO nessie_auth_broker_owner;
GRANT UPDATE(session_id) ON security.uoa_binding_intents TO nessie_auth_broker_owner;
CREATE POLICY fixed_binding_intent ON security.uoa_binding_intents TO nessie_auth_broker_owner
 USING(security.current_control()->>'kind'='verified_uoa_binding'
  AND id::text=security.current_control()->>'authorityRef'
  AND fence=security.current_control()->>'authorityFence')
 WITH CHECK(security.current_control()->>'kind'='verified_uoa_binding'
  AND id::text=security.current_control()->>'authorityRef'
  AND fence=security.current_control()->>'authorityFence');
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','uoa_binding_intents','table','I');

GRANT INSERT(id,external_org_id,updated_at) ON public.organizations TO nessie_auth_broker_owner;
GRANT INSERT(id,organization_id,external_org_id,external_team_id,updated_at) ON public.teams TO nessie_auth_broker_owner;
CREATE POLICY exact_uoa_subject_binding ON public.users FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_bind_verified_team','auth_issue_scoped_session')
  AND security.current_control()->>'kind'='verified_uoa_binding'
  AND uoa_sub=security.current_control()->>'uoaSubject');
CREATE POLICY exact_uoa_subject_binding_insert ON public.users FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_bind_verified_team'
  AND security.current_control()->>'kind'='verified_uoa_binding' AND uoa_sub=security.current_control()->>'uoaSubject'
  AND email IS NULL AND display_name IS NULL AND password_hash IS NULL AND avatar_url IS NULL
  AND avatar_attachment_id IS NULL AND local_avatar_asset_id IS NULL AND pronouns IS NULL AND preferences IS NULL
  AND NOT super_admin AND token_version=0);
CREATE POLICY exact_uoa_org_binding ON public.organizations FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_bind_verified_team'
  AND security.current_control()->>'kind'='verified_uoa_binding'
  AND external_org_id=security.current_control()->>'externalOrganizationId');
CREATE POLICY exact_uoa_org_binding_insert ON public.organizations FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_bind_verified_team'
  AND security.current_control()->>'kind'='verified_uoa_binding'
  AND external_org_id=security.current_control()->>'externalOrganizationId'
  AND name IS NULL AND logo_attachment_id IS NULL AND local_brand_asset_id IS NULL);
CREATE POLICY exact_uoa_team_binding ON public.teams FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_bind_verified_team'
  AND security.current_control()->>'kind'='verified_uoa_binding'
  AND external_org_id=security.current_control()->>'externalOrganizationId'
  AND external_team_id=security.current_control()->>'externalTeamId');
CREATE POLICY exact_uoa_team_binding_insert ON public.teams FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_bind_verified_team'
  AND security.current_control()->>'kind'='verified_uoa_binding'
  AND external_org_id=security.current_control()->>'externalOrganizationId'
  AND external_team_id=security.current_control()->>'externalTeamId' AND name IS NULL AND NOT system_managed
  AND EXISTS(SELECT 1 FROM public.organizations o WHERE o.id=teams.organization_id
    AND o.external_org_id=security.current_control()->>'externalOrganizationId'));

CREATE FUNCTION security.auth_bind_verified_team(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $bind$
DECLARE control jsonb := security.require_control(input,'auth_bind_verified_team','nessie_auth_control');
 org_id uuid; team_id uuid; user_id uuid; subject_version bigint; intent security.uoa_binding_intents;
 issuer_expiry timestamptz;
BEGIN
 IF input-'_controlAssertion'-ARRAY['providerId','issuerExpiresAt']<>'{}'::jsonb
  OR jsonb_typeof(input->'providerId') IS DISTINCT FROM 'string' OR length(input->>'providerId') NOT BETWEEN 1 AND 200
  OR jsonb_typeof(input->'issuerExpiresAt') IS DISTINCT FROM 'string'
  OR control->>'kind' IS DISTINCT FROM 'verified_uoa_binding' OR control->>'issuerId' IS DISTINCT FROM 'nessie.uoa.exchange.v1'
  OR control->>'authorityFence' !~ '^[0-9a-f]{64}$' OR control->>'principalId' IS NOT NULL
  OR control->>'organizationId' IS NOT NULL OR control->>'teamId' IS NOT NULL THEN
  RAISE EXCEPTION 'Verified UOA binding refused' USING ERRCODE='42501'; END IF;
 issuer_expiry := (input->>'issuerExpiresAt')::timestamptz;
 IF issuer_expiry<=statement_timestamp() OR issuer_expiry>statement_timestamp()+interval '366 days' THEN
  RAISE EXCEPTION 'Issuer expiry refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.uoa.org:'||(control->>'externalOrganizationId'),0));
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.uoa.team:'||(control->>'externalOrganizationId')
   ||':'||(control->>'externalTeamId'),0));
 INSERT INTO public.users(id,uoa_sub,updated_at) VALUES(gen_random_uuid(),control->>'uoaSubject',statement_timestamp())
  ON CONFLICT(uoa_sub) DO NOTHING;
 SELECT u.id,u.token_version INTO user_id,subject_version FROM public.users u WHERE u.uoa_sub=control->>'uoaSubject';
 INSERT INTO public.organizations(id,external_org_id,updated_at)
  VALUES(gen_random_uuid(),control->>'externalOrganizationId',statement_timestamp()) ON CONFLICT(external_org_id) DO NOTHING;
 SELECT o.id INTO org_id FROM public.organizations o WHERE o.external_org_id=control->>'externalOrganizationId';
 INSERT INTO public.teams(id,organization_id,external_org_id,external_team_id,updated_at)
  VALUES(gen_random_uuid(),org_id,control->>'externalOrganizationId',control->>'externalTeamId',statement_timestamp())
  ON CONFLICT(external_team_id) DO NOTHING;
 SELECT t.id INTO team_id FROM public.teams t WHERE t.organization_id=org_id
  AND t.external_org_id=control->>'externalOrganizationId' AND t.external_team_id=control->>'externalTeamId' AND NOT t.system_managed;
 IF user_id IS NULL OR org_id IS NULL OR team_id IS NULL THEN
  RAISE EXCEPTION 'Canonical UOA directory conflict' USING ERRCODE='42501'; END IF;
 INSERT INTO security.uoa_binding_intents(id,fence,principal_id,subject_version,organization_id,team_id,
  external_org_id,external_team_id,uoa_subject,uoa_token_version,provider_id,issuer_expires_at,expires_at)
 VALUES((control->>'authorityRef')::uuid,control->>'authorityFence',user_id,subject_version,org_id,team_id,
  control->>'externalOrganizationId',control->>'externalTeamId',control->>'uoaSubject',
  (control->>'uoaTokenVersion')::bigint,input->>'providerId',issuer_expiry,to_timestamp((control->>'expiresAt')::double precision/1000));
 RETURN jsonb_build_object('userId',user_id,'subjectVersion',subject_version::text,'organizationId',org_id,'teamId',team_id,
  'intentId',control->>'authorityRef','intentFence',control->>'authorityFence');
END $bind$;
ALTER FUNCTION security.auth_bind_verified_team(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_bind_verified_team(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_bind_verified_team(jsonb) TO nessie_auth_control;

GRANT INSERT(id,user_id,user_agent,selected_organization_id,selected_team_id,scope_generation,last_seen_at)
 ON public.auth_sessions TO nessie_auth_broker_owner;
CREATE POLICY exact_new_scoped_session ON public.auth_sessions FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_issue_scoped_session'
  AND security.current_control()->>'kind'='verified_uoa_binding' AND revoked_at IS NULL AND scope_generation=0
  AND EXISTS(SELECT 1 FROM security.uoa_binding_intents i WHERE i.id::text=security.current_control()->>'authorityRef'
    AND i.fence=security.current_control()->>'authorityFence' AND i.session_id=auth_sessions.id
    AND i.principal_id=auth_sessions.user_id AND i.organization_id=auth_sessions.selected_organization_id
    AND i.team_id=auth_sessions.selected_team_id AND i.expires_at>statement_timestamp()));
CREATE FUNCTION security.auth_issue_scoped_session(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $issue$
DECLARE control jsonb := security.require_control(input,'auth_issue_scoped_session','nessie_auth_control');
 intent security.uoa_binding_intents; new_session_id uuid := gen_random_uuid();
BEGIN
 IF input-'_controlAssertion'-ARRAY['intentId','intentFence','userAgent']<>'{}'::jsonb
  OR input->>'intentId' IS DISTINCT FROM control->>'authorityRef' OR input->>'intentFence' IS DISTINCT FROM control->>'authorityFence'
  OR jsonb_typeof(input->'userAgent') IS DISTINCT FROM 'string' OR length(input->>'userAgent')>512
  OR control->>'kind' IS DISTINCT FROM 'verified_uoa_binding' OR control->>'issuerId' IS DISTINCT FROM 'nessie.uoa.exchange.v1' THEN
  RAISE EXCEPTION 'Scoped session intent refused' USING ERRCODE='42501'; END IF;
 SELECT i.* INTO intent FROM security.uoa_binding_intents i
  WHERE i.id=(control->>'authorityRef')::uuid AND i.fence=control->>'authorityFence' AND i.session_id IS NULL
   AND i.external_org_id=control->>'externalOrganizationId' AND i.external_team_id=control->>'externalTeamId'
   AND i.uoa_subject=control->>'uoaSubject' AND i.uoa_token_version::text=control->>'uoaTokenVersion'
   AND i.expires_at>statement_timestamp() AND i.issuer_expires_at>statement_timestamp()
  FOR UPDATE;
 IF intent.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=intent.principal_id
  AND u.token_version=intent.subject_version AND u.uoa_sub=intent.uoa_subject) THEN
  RAISE EXCEPTION 'Scoped session intent unavailable' USING ERRCODE='42501'; END IF;
 UPDATE security.uoa_binding_intents SET session_id=new_session_id WHERE id=intent.id;
 INSERT INTO public.auth_sessions(id,user_id,user_agent,selected_organization_id,selected_team_id,scope_generation,last_seen_at)
 VALUES(new_session_id,intent.principal_id,NULLIF(input->>'userAgent',''),intent.organization_id,intent.team_id,0,statement_timestamp());
 INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,subject_version,organization_id,team_id,
  external_org_id,external_team_id,uoa_subject,uoa_token_version,provider_id,evidence_digest,expires_at)
 VALUES(new_session_id,0,intent.principal_id,intent.subject_version,intent.organization_id,intent.team_id,
  intent.external_org_id,intent.external_team_id,intent.uoa_subject,intent.uoa_token_version,
  intent.provider_id,control->>'evidenceDigest',intent.issuer_expires_at);
 RETURN jsonb_build_object('organizationId',intent.organization_id,'teamId',intent.team_id,
  'principalKind','user','principalId',intent.principal_id,'subjectVersion',intent.subject_version::text,
  'authorityKind','human_session','authorityRef',new_session_id,'authorityFence','0','evidenceDigest',control->>'evidenceDigest',
  'externalOrganizationId',intent.external_org_id,'externalTeamId',intent.external_team_id,
  'uoaSubject',intent.uoa_subject,'uoaTokenVersion',intent.uoa_token_version,'localOrganizationRole',NULL,'localTeamRole',NULL,
  'sourceMode','interactive','expiresAt',(control->>'expiresAt')::bigint);
END $issue$;
ALTER FUNCTION security.auth_issue_scoped_session(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_issue_scoped_session(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_issue_scoped_session(jsonb) TO nessie_auth_control;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('auth_bind_verified_team','auth_issue_scoped_session');
SELECT security.record_table_contracts('public',ARRAY['users','organizations','teams','auth_sessions']);
SELECT security.record_table_contracts('security',ARRAY['uoa_binding_intents']);
