-- A native bearer can request renewal only for its captured original issuer.
-- The opaque intent is attribution for the fixed original-human admission,
-- never an admission reconstructed from a copied device/session DTO.
CREATE TABLE security.voice_rotation_intents (
 id uuid PRIMARY KEY DEFAULT public.gen_random_uuid(),
 fence text NOT NULL CHECK(fence~'^[0-9a-f]{64}$'),
 credential_id uuid NOT NULL,credential_token_hash text NOT NULL CHECK(credential_token_hash~'^[0-9a-f]{64}$'),
 original_binding jsonb NOT NULL,original_session_digest text NOT NULL CHECK(original_session_digest~'^[0-9a-f]{64}$'),
 issuing_control jsonb NOT NULL,expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 consumed_at timestamptz,consumer_backend_pid integer,consumer_full_xid text,
 successor_id uuid,successor_token_hash text CHECK(successor_token_hash~'^[0-9a-f]{64}$'),
 CHECK((consumed_at IS NULL)=(consumer_backend_pid IS NULL)),
 CHECK((consumed_at IS NULL)=(consumer_full_xid IS NULL)),
 CHECK((consumed_at IS NULL)=(successor_id IS NULL)),
 CHECK((consumed_at IS NULL)=(successor_token_hash IS NULL))
);
ALTER TABLE security.voice_rotation_intents OWNER TO nessie_data_owner;
ALTER TABLE security.voice_rotation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.voice_rotation_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.voice_rotation_intents FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON security.voice_rotation_intents TO nessie_auth_broker_owner;
GRANT SELECT ON security.voice_rotation_intents TO nessie_scope_verifier;
CREATE POLICY fixed_voice_intent ON security.voice_rotation_intents TO nessie_auth_broker_owner
 USING(true) WITH CHECK(true);
CREATE POLICY voice_intent_metadata ON security.voice_rotation_intents FOR SELECT TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','voice_rotation_intents','table','PRIVATE_AUTHORITY');

CREATE FUNCTION security.original_voice_control_source() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE c jsonb:=security.current_control(); b jsonb;
BEGIN
 IF c IS NULL OR c->>'kind' IS DISTINCT FROM 'credential_authority'
  OR c->>'issuerId' IS DISTINCT FROM 'voice_credential'
  OR c->>'operation' NOT IN ('auth_begin_voice_rotation','auth_inspect_voice_rotation')
  OR (c->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN NULL; END IF;
 b:=security.credential_source_metadata(jsonb_build_object('authorityKind','voice_credential','principalKind','user',
  'authorityRef',c->>'authorityRef','authorityFence',c->>'authorityFence','principalId',c->>'principalId',
  'subjectVersion',c->>'subjectVersion','organizationId',c->>'organizationId','teamId',c->>'teamId',
  'externalOrganizationId',c->>'externalOrganizationId','externalTeamId',c->>'externalTeamId'));
 IF b IS NULL OR b->>'credential_token_hash' IS DISTINCT FROM c->>'evidenceDigest'
  OR b->>'uoa_subject' IS DISTINCT FROM c->>'uoaSubject'
  OR b->>'uoa_token_version' IS DISTINCT FROM c->>'uoaTokenVersion'
  OR (b->>'expires_at')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN b;
END $source$;
ALTER FUNCTION security.original_voice_control_source() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_control_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_control_source() TO nessie_auth_broker_owner;

CREATE FUNCTION security.auth_begin_voice_rotation(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $begin$
DECLARE c jsonb:=security.require_control(input,'auth_begin_voice_rotation','nessie_auth_control');
 b jsonb; s jsonb; i security.voice_rotation_intents;
BEGIN
 IF input-'_controlAssertion'<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 b:=security.original_voice_control_source();
 IF b IS NULL THEN RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 s:=security.session_source_metadata(jsonb_build_object('authorityKind','human_session','principalKind','user',
  'authorityRef',b->>'original_session_id','authorityFence',b->>'original_scope_generation',
  'principalId',b->>'principal_id','subjectVersion',b->>'subject_version',
  'organizationId',b->>'organization_id','teamId',b->>'team_id',
  'externalOrganizationId',b->>'external_org_id','externalTeamId',b->>'external_team_id'));
 IF s IS NULL OR (s->>'expires_at')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.voice_rotation_intents(fence,credential_id,credential_token_hash,original_binding,
  original_session_digest,issuing_control,expires_at)
 VALUES(encode(public.gen_random_bytes(32),'hex'),(b->>'credential_id')::uuid,b->>'credential_token_hash',b,
  s->>'evidence_digest',c,LEAST(clock_timestamp()+interval '30 seconds',
   to_timestamp((c->>'expiresAt')::numeric/1000),(b->>'expires_at')::timestamptz,(s->>'expires_at')::timestamptz))
 RETURNING * INTO i;
 IF security.original_voice_control_source() IS DISTINCT FROM b OR i.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('intentId',i.id,'intentFence',i.fence,
  'expiresAt',floor(extract(epoch FROM i.expires_at)*1000)::bigint);
END $begin$;
ALTER FUNCTION security.auth_begin_voice_rotation(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_voice_rotation(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_voice_rotation(jsonb) TO nessie_auth_control;

-- Only the original presented bearer may resolve its own original human.
CREATE FUNCTION security.inspect_original_voice_rotation_issuer(intent_id uuid,intent_fence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $issuer$
DECLARE i security.voice_rotation_intents; b jsonb:=security.original_voice_control_source(); s jsonb;
 c jsonb:=security.current_control(); organization_role text; team_role text;
BEGIN
 SELECT a.* INTO i FROM security.voice_rotation_intents a WHERE a.id=intent_id AND a.fence=intent_fence
  AND a.consumed_at IS NULL AND a.expires_at>clock_timestamp();
 IF i.id IS NULL OR b IS NULL OR i.original_binding IS DISTINCT FROM b
  OR i.credential_token_hash IS DISTINCT FROM c->>'evidenceDigest'
  OR i.issuing_control-ARRAY['issuedAt','expiresAt','operation','nonce','inputDigest']
   IS DISTINCT FROM c-ARRAY['issuedAt','expiresAt','operation','nonce','inputDigest'] THEN RETURN NULL; END IF;
 s:=security.session_source_metadata(jsonb_build_object('authorityKind','human_session','principalKind','user',
  'authorityRef',b->>'original_session_id','authorityFence',b->>'original_scope_generation',
  'principalId',b->>'principal_id','subjectVersion',b->>'subject_version',
  'organizationId',b->>'organization_id','teamId',b->>'team_id',
  'externalOrganizationId',b->>'external_org_id','externalTeamId',b->>'external_team_id'));
 IF s IS NULL OR s->>'evidence_digest' IS DISTINCT FROM i.original_session_digest
  OR s->>'uoa_subject' IS DISTINCT FROM b->>'uoa_subject'
  OR s->>'uoa_token_version' IS DISTINCT FROM b->>'uoa_token_version'
  OR s->>'provider_id' IS DISTINCT FROM b->>'provider_id'
  OR (s->>'expires_at')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
 IF b->>'uoa_subject' IS NULL THEN
  SELECT m.role::text INTO organization_role FROM public.organization_members m
   WHERE m.organization_id=(b->>'organization_id')::uuid AND m.user_id=(b->>'principal_id')::uuid
    AND m.deactivated_at IS NULL;
  SELECT m.role::text INTO team_role FROM public.team_members m
   WHERE m.team_id=(b->>'team_id')::uuid AND m.user_id=(b->>'principal_id')::uuid;
  IF organization_role IS NULL OR team_role IS NULL THEN RETURN NULL; END IF;
 END IF;
 IF i.expires_at<=clock_timestamp() OR security.original_voice_control_source() IS DISTINCT FROM b THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('organizationId',b->>'organization_id','teamId',b->>'team_id',
  'principalKind','user','principalId',b->>'principal_id','subjectVersion',b->>'subject_version',
  'authorityKind','human_session','authorityRef',b->>'original_session_id',
  'authorityFence',b->>'original_scope_generation','evidenceDigest',i.original_session_digest,
  'externalOrganizationId',b->>'external_org_id','externalTeamId',b->>'external_team_id',
  'uoaSubject',b->>'uoa_subject','uoaTokenVersion',(b->>'uoa_token_version')::bigint,
  'localOrganizationRole',organization_role,'localTeamRole',team_role,'sourceMode','interactive',
  'expiresAt',LEAST((c->>'expiresAt')::bigint,floor(extract(epoch FROM i.expires_at)*1000)::bigint,
   floor(extract(epoch FROM (s->>'expires_at')::timestamptz)*1000)::bigint));
END $issuer$;
ALTER FUNCTION security.inspect_original_voice_rotation_issuer(uuid,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.inspect_original_voice_rotation_issuer(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.inspect_original_voice_rotation_issuer(uuid,text) TO nessie_auth_broker_owner;

CREATE POLICY local_voice_issuer_org_role ON public.organization_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND security.current_control()->>'operation'='auth_inspect_voice_rotation'
  AND organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId'
  AND security.original_voice_control_source() IS NOT NULL);
CREATE POLICY local_voice_issuer_team_role ON public.team_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND security.current_control()->>'operation'='auth_inspect_voice_rotation'
  AND team_id::text=security.current_control()->>'teamId'
  AND user_id::text=security.current_control()->>'principalId'
  AND security.original_voice_control_source() IS NOT NULL);

CREATE FUNCTION security.auth_inspect_voice_rotation(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE c jsonb:=security.require_control(input,'auth_inspect_voice_rotation','nessie_auth_control'); p jsonb:=input-'_controlAssertion';
BEGIN
 IF p-ARRAY['intentId','intentFence']<>'{}'::jsonb OR jsonb_typeof(p->'intentId') IS DISTINCT FROM 'string'
  OR p->>'intentId' !~ '^[0-9a-f-]{36}$' OR jsonb_typeof(p->'intentFence') IS DISTINCT FROM 'string'
  OR p->>'intentFence' !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 RETURN security.inspect_original_voice_rotation_issuer((p->>'intentId')::uuid,p->>'intentFence');
END $inspect$;
ALTER FUNCTION security.auth_inspect_voice_rotation(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_inspect_voice_rotation(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_inspect_voice_rotation(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('original_voice_control_source','auth_begin_voice_rotation','inspect_original_voice_rotation_issuer','auth_inspect_voice_rotation');
SELECT security.record_table_contracts('security',ARRAY['voice_rotation_intents']);
SELECT security.record_table_contracts('public',ARRAY['organization_members','team_members']);
