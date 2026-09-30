-- A sibling Team is bound only after its original interactive authorizer has
-- obtained a one-use creation intent. No product roots or session retargets.
CREATE TABLE security.team_creation_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), fence text NOT NULL DEFAULT encode(public.gen_random_bytes(32),'hex'),
 original_control jsonb NOT NULL, original_binding jsonb NOT NULL,
 local_name text, created_team_id uuid, external_new_team_id text, use_nonce uuid,
 expires_at timestamptz NOT NULL, consumed_at timestamptz,
 CHECK(fence~'^[0-9a-f]{64}$'), CHECK(local_name IS NULL OR length(local_name) BETWEEN 1 AND 100)
);
ALTER TABLE security.team_creation_intents OWNER TO nessie_data_owner;
ALTER TABLE security.team_creation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.team_creation_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.team_creation_intents FROM PUBLIC;
GRANT SELECT,INSERT ON security.team_creation_intents TO nessie_auth_broker_owner;
GRANT UPDATE(created_team_id,external_new_team_id,use_nonce,consumed_at) ON security.team_creation_intents
 TO nessie_auth_broker_owner;
CREATE POLICY fixed_creation_intent ON security.team_creation_intents TO nessie_auth_broker_owner
 USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','team_creation_intents','table','I');

CREATE FUNCTION security.auth_original_personal_binding(control jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $original$
DECLARE scope jsonb; fields jsonb; metadata jsonb; source jsonb; binding jsonb; mode text;
BEGIN
 IF control IS NULL OR control->>'operation' NOT IN ('auth_begin_purpose_capability','auth_get_super_admin')
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM statement_timestamp())*1000)::bigint THEN RETURN NULL; END IF;
 scope := jsonb_build_object('authorityKind',CASE control->>'kind' WHEN 'interactive_session' THEN 'human_session'
   WHEN 'credential_authority' THEN control->>'issuerId' END,'principalKind','user',
  'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion',
  'organizationId',control->>'organizationId','teamId',control->>'teamId',
  'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
  'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId');
 IF control->>'kind'='interactive_session' AND control->>'issuerId'='nessie.session.v1' THEN
  binding := security.session_source_metadata(scope); mode := 'interactive';
 ELSIF control->>'kind'='credential_authority' THEN
  binding := security.credential_source_metadata(scope); mode := 'credential';
 ELSIF control->>'kind'='job_receipt' AND control->>'issuerId'='dispatch' THEN
  IF to_regprocedure('security.job_scope_metadata(jsonb)') IS NULL THEN RETURN NULL; END IF;
  fields := jsonb_build_array('','','','','','','',control->>'organizationId',control->>'teamId','user',
   control->>'principalId',control->>'subjectVersion','job_claim',control->>'authorityRef',control->>'authorityFence',
   '','','',control->>'expiresAt');
  metadata := security.job_scope_metadata(fields);
  IF metadata IS NULL THEN RETURN NULL; END IF;
  source := security.source_authority_record((metadata->>'sourceAuthorityRef')::uuid,metadata->>'sourceAuthorityFence');
  IF source IS NULL OR source->>'issuingAuthorityKind'<>'human_session' OR source->>'principalKind'<>'user' THEN RETURN NULL; END IF;
  mode := source->>'sourceMode';
  IF mode<>'interactive' THEN RETURN NULL; END IF;
  scope := scope||jsonb_build_object('authorityKind','human_session','authorityRef',source->>'issuingAuthorityRef',
   'authorityFence',source->>'issuingAuthorityFence');
  binding := security.session_source_metadata(scope);
 ELSE RETURN NULL; END IF;
 IF binding IS NULL OR binding->>'principal_id' IS DISTINCT FROM control->>'principalId'
  OR binding->>'subject_version' IS DISTINCT FROM control->>'subjectVersion'
  OR binding->>'organization_id' IS DISTINCT FROM control->>'organizationId'
  OR binding->>'team_id' IS DISTINCT FROM control->>'teamId'
  OR binding->>'external_org_id' IS DISTINCT FROM control->>'externalOrganizationId'
  OR binding->>'external_team_id' IS DISTINCT FROM control->>'externalTeamId'
  OR binding->>'uoa_subject' IS DISTINCT FROM control->>'uoaSubject'
  OR binding->>'uoa_token_version' IS DISTINCT FROM control->>'uoaTokenVersion' THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users u JOIN public.teams t ON t.id=(binding->>'team_id')::uuid
  JOIN public.organizations o ON o.id=t.organization_id WHERE u.id=(binding->>'principal_id')::uuid
   AND u.token_version::text=binding->>'subject_version' AND u.uoa_sub IS NOT DISTINCT FROM binding->>'uoa_subject'
   AND t.organization_id::text=binding->>'organization_id' AND NOT t.system_managed
   AND o.external_org_id IS NOT DISTINCT FROM binding->>'external_org_id'
   AND t.external_org_id IS NOT DISTINCT FROM binding->>'external_org_id'
   AND t.external_team_id IS NOT DISTINCT FROM binding->>'external_team_id') THEN RETURN NULL; END IF;
 RETURN binding||jsonb_build_object('source_mode',mode);
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $original$;
ALTER FUNCTION security.auth_original_personal_binding(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_original_personal_binding(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_original_personal_binding(jsonb) TO nessie_auth_broker_owner;

CREATE FUNCTION security.auth_team_creation_row_permitted(row_data jsonb,row_kind text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $row$
DECLARE control jsonb := security.current_control(); intent security.team_creation_intents;
BEGIN
 IF control IS NULL OR control->>'operation'<>'auth_begin_purpose_capability' THEN RETURN false; END IF;
 SELECT i.* INTO intent FROM security.team_creation_intents i WHERE i.use_nonce=(control->>'nonce')::uuid
  AND i.created_team_id IS NOT NULL AND i.consumed_at IS NULL AND i.expires_at>statement_timestamp();
 IF intent.id IS NULL THEN RETURN false; END IF;
 IF row_kind='member' THEN
  RETURN intent.local_name IS NOT NULL AND security.local_identity_enabled()
   AND row_data->>'team_id'=intent.created_team_id::text
   AND row_data->>'user_id'=intent.original_binding->>'principal_id' AND row_data->>'role'='admin';
 END IF;
 IF row_kind NOT IN ('insert','select') OR row_data->>'organization_id'<>intent.original_binding->>'organization_id'
  OR row_data->>'system_managed'<>'false' THEN RETURN false; END IF;
 IF intent.local_name IS NOT NULL THEN
  RETURN security.local_identity_enabled() AND row_data->>'id'=intent.created_team_id::text
   AND row_data->>'external_org_id' IS NULL AND row_data->>'external_team_id' IS NULL
   AND row_data->>'name'=intent.local_name;
 END IF;
 RETURN row_data->>'external_org_id'=intent.original_binding->>'external_org_id'
  AND row_data->>'external_team_id'=intent.external_new_team_id
  AND (row_kind='select' OR row_data->>'id'=intent.created_team_id::text AND row_data->>'name' IS NULL);
END $row$;
ALTER FUNCTION security.auth_team_creation_row_permitted(jsonb,text) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_team_creation_row_permitted(jsonb,text) FROM PUBLIC;
GRANT INSERT(name) ON public.teams TO nessie_auth_broker_owner;
GRANT SELECT(created_at,call_provider) ON public.teams TO nessie_auth_broker_owner;
GRANT INSERT(id,team_id,user_id,role) ON public.team_members TO nessie_auth_broker_owner;
CREATE POLICY exact_created_team_read ON public.teams FOR SELECT TO nessie_auth_broker_owner
 USING(security.auth_team_creation_row_permitted(to_jsonb(teams),'select'));
CREATE POLICY exact_created_team_insert ON public.teams FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.auth_team_creation_row_permitted(to_jsonb(teams),'insert'));
CREATE POLICY exact_local_creator_member ON public.team_members FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.auth_team_creation_row_permitted(to_jsonb(team_members),'member'));

-- Membership is identity metadata, without an invented content-owner tuple.
-- The AUTH intent above admits writes; this guard validates only actual local
-- directory references. UOA-bound directories never acquire local members.
GRANT SELECT(external_org_id,external_team_id) ON public.teams TO nessie_reference_guard_owner;
GRANT SELECT(uoa_sub) ON public.users TO nessie_reference_guard_owner;
CREATE OR REPLACE FUNCTION security.valid_team_members_references(r jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
  WHERE t.id::text=r->>'team_id' AND NOT t.system_managed AND t.external_org_id IS NULL
   AND t.external_team_id IS NULL AND o.external_org_id IS NULL)
  AND EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'user_id' AND u.uoa_sub IS NULL)
$references$;
CREATE OR REPLACE FUNCTION security.valid_organization_members_references(r jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT EXISTS(SELECT 1 FROM public.organizations o WHERE o.id::text=r->>'organization_id'
   AND o.external_org_id IS NULL)
  AND EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'user_id' AND u.uoa_sub IS NULL)
$references$;
UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('valid_team_members_references','valid_organization_members_references')
 AND c.schema_name='security' AND c.object_name=p.proname AND c.object_kind='function'
 AND c.signature=p.proargtypes::text;

-- Retain the published family handler as a private literal delegate. It still
-- verifies the public operation and consumes its nonce exactly once itself.
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_family_purpose_capability;
REVOKE ALL ON FUNCTION security.auth_begin_family_purpose_capability(jsonb) FROM nessie_auth_control;
DELETE FROM security.protected_catalogue WHERE schema_name='security' AND object_kind='function'
 AND object_name='auth_begin_purpose_capability' AND signature='3802';
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $purpose$
DECLARE control jsonb; binding jsonb; intent security.team_creation_intents; roles jsonb;
 purpose text := input->>'purpose'; created record; expiry timestamptz;
BEGIN
 IF purpose IN ('own_uoa_personal_settings','push_recipient_personal_settings') THEN
  RETURN security.auth_begin_family_purpose_capability(input);
 END IF;
 control := security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 IF purpose NOT IN ('prepare_team_creation','bind_created_uoa_team','create_local_team')
  OR jsonb_typeof(input->'purpose') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'Closed team creation purpose required' USING ERRCODE='42501'; END IF;
 IF purpose='bind_created_uoa_team' THEN
  IF input-'_controlAssertion'-ARRAY['purpose','intentId','intentFence']<>'{}'::jsonb
   OR jsonb_typeof(input->'intentId') IS DISTINCT FROM 'string'
   OR input->>'intentId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR jsonb_typeof(input->'intentFence') IS DISTINCT FROM 'string' OR input->>'intentFence' !~ '^[0-9a-f]{64}$'
   OR control->>'kind'<>'verified_uoa_binding' OR control->>'uoaOrganizationRole' NOT IN ('owner','admin') THEN
   RAISE EXCEPTION 'Verified created Team proof refused' USING ERRCODE='42501'; END IF;
  SELECT i.* INTO intent FROM security.team_creation_intents i WHERE i.id=(input->>'intentId')::uuid
   AND i.fence=input->>'intentFence' AND i.local_name IS NULL AND i.consumed_at IS NULL
   AND i.expires_at>statement_timestamp() FOR UPDATE;
  binding := security.auth_original_personal_binding(intent.original_control);
  IF intent.id IS NULL OR binding IS NULL OR binding->>'source_mode'<>'interactive'
   OR control->>'issuerId' IS DISTINCT FROM (CASE intent.original_control->>'kind'
    WHEN 'interactive_session' THEN 'nessie.uoa.team-create.v1' WHEN 'job_receipt' THEN 'nessie.uoa.team-create-job.v1' END)
   OR EXISTS(SELECT 1 FROM unnest(ARRAY['principalId','subjectVersion','organizationId','teamId','authorityRef','authorityFence',
     'externalOrganizationId','uoaSubject','uoaTokenVersion']) k
    WHERE control->>k IS DISTINCT FROM intent.original_control->>k)
   OR control->>'externalTeamId'=binding->>'external_team_id' THEN
   RAISE EXCEPTION 'Original Team creation authority changed' USING ERRCODE='42501'; END IF;
  UPDATE security.team_creation_intents SET created_team_id=gen_random_uuid(),
   external_new_team_id=control->>'externalTeamId',use_nonce=(control->>'nonce')::uuid
   WHERE id=intent.id RETURNING * INTO intent;
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie.uoa.team:'||(control->>'externalOrganizationId')
    ||':'||(control->>'externalTeamId'),0));
  INSERT INTO public.teams(id,organization_id,external_org_id,external_team_id,updated_at)
   VALUES(intent.created_team_id,(binding->>'organization_id')::uuid,control->>'externalOrganizationId',
    control->>'externalTeamId',statement_timestamp()) ON CONFLICT(external_team_id) DO NOTHING;
  SELECT t.id,t.organization_id,t.created_at,t.call_provider INTO created FROM public.teams t
   WHERE t.organization_id=(binding->>'organization_id')::uuid
   AND t.external_org_id=control->>'externalOrganizationId' AND t.external_team_id=control->>'externalTeamId'
   AND NOT t.system_managed;
 ELSE
  binding := security.auth_original_personal_binding(control);
  IF binding IS NULL OR binding->>'source_mode'<>'interactive' THEN
   RAISE EXCEPTION 'Original interactive human authority required' USING ERRCODE='42501'; END IF;
  IF purpose='prepare_team_creation' THEN
   IF input-'_controlAssertion'-'purpose'<>'{}'::jsonb OR binding->>'uoa_subject' IS NULL
    OR control->>'uoaOrganizationRole' NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'Live UOA organization administrator required' USING ERRCODE='42501'; END IF;
  ELSE
   roles := security.local_current_roles();
   IF input-'_controlAssertion'-ARRAY['purpose','name']<>'{}'::jsonb OR NOT security.local_identity_enabled()
    OR binding->>'uoa_subject' IS NOT NULL OR roles->>'organizationRole' NOT IN ('owner','admin') OR roles IS NULL
    OR jsonb_typeof(input->'name') IS DISTINCT FROM 'string' OR length(btrim(input->>'name')) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Deliberate local organization administrator required' USING ERRCODE='42501'; END IF;
  END IF;
  expiry := LEAST(statement_timestamp()+interval '20 seconds',to_timestamp((control->>'expiresAt')::numeric/1000),
   (binding->>'expires_at')::timestamptz);
  INSERT INTO security.team_creation_intents(original_control,original_binding,local_name,expires_at)
   VALUES(control,binding,CASE WHEN purpose='create_local_team' THEN btrim(input->>'name') END,expiry) RETURNING * INTO intent;
  IF purpose='prepare_team_creation' THEN
   RETURN jsonb_build_object('intentId',intent.id,'intentFence',intent.fence,
    'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
  END IF;
  UPDATE security.team_creation_intents SET created_team_id=gen_random_uuid(),use_nonce=(control->>'nonce')::uuid
   WHERE id=intent.id RETURNING * INTO intent;
  INSERT INTO public.teams(id,organization_id,name,updated_at)
   VALUES(intent.created_team_id,(binding->>'organization_id')::uuid,intent.local_name,statement_timestamp());
  SELECT t.id,t.organization_id,t.created_at,t.call_provider INTO created FROM public.teams t
   WHERE t.id=intent.created_team_id;
  INSERT INTO public.team_members(id,team_id,user_id,role)
   VALUES(gen_random_uuid(),created.id,(binding->>'principal_id')::uuid,'admin');
 END IF;
 IF created.id IS NULL THEN RAISE EXCEPTION 'Canonical Team creation binding conflict' USING ERRCODE='42501'; END IF;
 UPDATE security.team_creation_intents SET consumed_at=statement_timestamp() WHERE id=intent.id;
 RETURN jsonb_build_object('id',created.id,'organizationId',created.organization_id,'createdAt',created.created_at,
  'callProvider',created.call_provider)||CASE WHEN intent.local_name IS NULL THEN '{}'::jsonb
   ELSE jsonb_build_object('name',intent.local_name,'memberCount',1) END;
END $purpose$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

GRANT SELECT(super_admin) ON public.users TO nessie_auth_broker_owner;
CREATE FUNCTION security.auth_get_super_admin(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $platform$
DECLARE control jsonb := security.require_control(input,'auth_get_super_admin','nessie_auth_control'); binding jsonb; value boolean;
BEGIN
 IF input-'_controlAssertion'<>'{}'::jsonb THEN RAISE EXCEPTION 'Own platform authority required' USING ERRCODE='42501'; END IF;
 binding := security.auth_original_personal_binding(control);
 IF binding IS NULL THEN RAISE EXCEPTION 'Original own platform authority changed' USING ERRCODE='42501'; END IF;
 SELECT u.super_admin INTO value FROM public.users u WHERE u.id=(binding->>'principal_id')::uuid
  AND u.token_version::text=binding->>'subject_version' AND u.uoa_sub IS NOT DISTINCT FROM binding->>'uoa_subject';
 IF value IS NULL THEN RAISE EXCEPTION 'Own platform subject unavailable' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('superAdmin',value);
END $platform$;
ALTER FUNCTION security.auth_get_super_admin(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_super_admin(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_super_admin(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('auth_original_personal_binding','auth_team_creation_row_permitted','auth_begin_family_purpose_capability',
  'auth_begin_purpose_capability','auth_get_super_admin');
SELECT security.record_table_contracts('security',ARRAY['team_creation_intents']);
SELECT security.record_table_contracts('public',ARRAY['users','teams','team_members']);
