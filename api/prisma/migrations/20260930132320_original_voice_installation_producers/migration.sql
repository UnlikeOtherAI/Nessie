-- Voice device identities are private personal product metadata. Their fixed
-- producers use the already admitted human; serving code cannot read class I.
-- The private verifier owns the lock and deferred guards below; the invoker
-- validator retains its closed serving ACL and gains only that NOLOGIN caller.
GRANT EXECUTE ON FUNCTION security.require_team_scope() TO nessie_scope_verifier;
-- A physical device slot carries two stable references, not a manufactured
-- Team/content owner. Original-human authority remains in the fixed producer.
CREATE OR REPLACE FUNCTION security.valid_voice_installations_references(r jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(r->>'organization_id' IS NOT NULL AND r->>'user_id' IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.organizations o WHERE o.id::text=r->>'organization_id')
  AND EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'user_id'),false)
$references$;
ALTER FUNCTION security.valid_voice_installations_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_voice_installations_references(jsonb) FROM PUBLIC;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname='valid_voice_installations_references' AND r.schema_name=n.nspname
 AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;

CREATE FUNCTION security.original_voice_human_source() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE c jsonb:=security.current_control(); s jsonb;
BEGIN
 IF c IS NULL OR c->>'kind' IS DISTINCT FROM 'interactive_session' OR c->>'issuerId' IS DISTINCT FROM 'nessie.session.v1'
  OR c->>'operation' NOT IN ('auth_register_voice_installation','auth_read_own_voice_installation','auth_revoke_own_voice_installation')
  OR (c->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN NULL; END IF;
 s:=security.session_source_metadata(jsonb_build_object('authorityKind','human_session','principalKind','user',
  'authorityRef',c->>'authorityRef','authorityFence',c->>'authorityFence','principalId',c->>'principalId',
  'subjectVersion',c->>'subjectVersion','organizationId',c->>'organizationId','teamId',c->>'teamId',
  'externalOrganizationId',c->>'externalOrganizationId','externalTeamId',c->>'externalTeamId'));
 IF s IS NULL OR s->>'uoa_subject' IS DISTINCT FROM c->>'uoaSubject'
  OR s->>'uoa_token_version' IS DISTINCT FROM c->>'uoaTokenVersion'
  OR (s->>'expires_at')::timestamptz<=clock_timestamp()
  OR NOT EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
   JOIN public.users u ON u.id=(s->>'principal_id')::uuid WHERE t.id=(s->>'team_id')::uuid
    AND t.organization_id=(s->>'organization_id')::uuid AND NOT t.system_managed
    AND u.token_version::text=s->>'subject_version' AND u.uoa_sub IS NOT DISTINCT FROM s->>'uoa_subject'
    AND o.external_org_id IS NOT DISTINCT FROM s->>'external_org_id'
    AND t.external_org_id IS NOT DISTINCT FROM s->>'external_org_id'
    AND t.external_team_id IS NOT DISTINCT FROM s->>'external_team_id'
    AND (s->>'uoa_subject' IS NOT NULL OR security.local_identity_enabled())) THEN RETURN NULL; END IF;
 RETURN s;
END $source$;
ALTER FUNCTION security.original_voice_human_source() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_human_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_human_source() TO nessie_auth_broker_owner;

CREATE POLICY voice_enrolment_local_org_member ON public.organization_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND security.current_control()->>'operation' IN
  ('auth_register_voice_installation','auth_read_own_voice_installation','auth_revoke_own_voice_installation')
  AND organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId' AND security.original_voice_human_source() IS NOT NULL);
CREATE POLICY voice_enrolment_local_team_member ON public.team_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND security.current_control()->>'operation' IN
  ('auth_register_voice_installation','auth_read_own_voice_installation','auth_revoke_own_voice_installation')
  AND team_id::text=security.current_control()->>'teamId'
  AND user_id::text=security.current_control()->>'principalId' AND security.original_voice_human_source() IS NOT NULL);

CREATE FUNCTION security.lock_original_voice_enrolment_source() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $lock$
DECLARE c jsonb:=security.current_control(); s jsonb:=security.original_voice_human_source(); key_expiry timestamptz;
 f jsonb:=security.control_frame(current_setting('nessie.control_assertion',true));
BEGIN
 IF s IS NULL THEN RAISE EXCEPTION 'Original voice device source refused' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM security.scope_deployments WHERE singleton AND active FOR SHARE;
 SELECT expires_at INTO key_expiry FROM security.scope_signing_keys
  WHERE key_id=f->>26 AND revoked_at IS NULL AND not_before<=clock_timestamp() FOR SHARE;
 PERFORM 1 FROM public.organizations WHERE id=(c->>'organizationId')::uuid FOR SHARE;
 PERFORM 1 FROM public.teams WHERE id=(c->>'teamId')::uuid FOR SHARE;
 PERFORM 1 FROM public.users WHERE id=(c->>'principalId')::uuid FOR SHARE;
 PERFORM 1 FROM public.auth_sessions WHERE id=(c->>'authorityRef')::uuid FOR SHARE;
 PERFORM 1 FROM security.session_authority_bindings WHERE session_id=(c->>'authorityRef')::uuid
  AND scope_generation=(c->>'authorityFence')::bigint FOR SHARE;
 IF s->>'uoa_subject' IS NULL THEN
  PERFORM 1 FROM public.organization_members WHERE organization_id=(c->>'organizationId')::uuid
   AND user_id=(c->>'principalId')::uuid AND deactivated_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original voice device source refused' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.team_members WHERE team_id=(c->>'teamId')::uuid AND user_id=(c->>'principalId')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original voice device source refused' USING ERRCODE='42501'; END IF;
 END IF;
 IF security.original_voice_human_source() IS DISTINCT FROM s OR key_expiry IS NULL OR key_expiry<=clock_timestamp()
  THEN RAISE EXCEPTION 'Original voice device source refused' USING ERRCODE='42501'; END IF;
 RETURN LEAST(key_expiry,(s->>'expires_at')::timestamptz,to_timestamp((c->>'expiresAt')::numeric/1000));
END $lock$;
ALTER FUNCTION security.lock_original_voice_enrolment_source() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.lock_original_voice_enrolment_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_original_voice_enrolment_source() TO nessie_auth_broker_owner;

CREATE TABLE security.voice_installation_producers (
 id uuid PRIMARY KEY DEFAULT public.gen_random_uuid(),installation_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('register','revoke')),source_control jsonb NOT NULL,
 source_session_digest text NOT NULL CHECK(source_session_digest~'^[0-9a-f]{64}$'),
 backend_pid integer NOT NULL,full_xid text NOT NULL,expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE security.voice_installation_producers OWNER TO nessie_data_owner;
ALTER TABLE security.voice_installation_producers ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.voice_installation_producers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.voice_installation_producers FROM PUBLIC;
GRANT SELECT,INSERT ON security.voice_installation_producers TO nessie_auth_broker_owner;
GRANT SELECT ON security.voice_installation_producers TO nessie_scope_verifier;
CREATE POLICY voice_device_producer ON security.voice_installation_producers TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
CREATE POLICY voice_device_producer_metadata ON security.voice_installation_producers FOR SELECT TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','voice_installation_producers','table','PRIVATE_AUTHORITY');

CREATE FUNCTION security.original_voice_installation_write_permitted(device_id uuid,action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
DECLARE c jsonb:=security.current_control();
BEGIN
 RETURN security.original_voice_human_source() IS NOT NULL AND EXISTS(
  SELECT 1 FROM security.voice_installation_producers p WHERE p.installation_id=device_id AND p.operation=action
   AND p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.expires_at>clock_timestamp() AND p.source_control IS NOT DISTINCT FROM c);
END $permit$;
ALTER FUNCTION security.original_voice_installation_write_permitted(uuid,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_installation_write_permitted(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_installation_write_permitted(uuid,text) TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,user_id,platform,label,revoked_at,last_seen_at,created_at),
 INSERT(id,organization_id,user_id,platform,label),UPDATE(revoked_at) ON public.voice_installations TO nessie_auth_broker_owner;
CREATE POLICY fixed_voice_enrolment_read ON public.voice_installations FOR SELECT TO nessie_auth_broker_owner
 USING(organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId' AND security.original_voice_human_source() IS NOT NULL);
CREATE POLICY fixed_voice_enrolment_insert ON public.voice_installations FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId' AND security.original_voice_installation_write_permitted(id,'register'));
CREATE POLICY fixed_voice_enrolment_revoke ON public.voice_installations FOR UPDATE TO nessie_auth_broker_owner
 USING(organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId' AND security.original_voice_installation_write_permitted(id,'revoke'))
 WITH CHECK(security.original_voice_installation_write_permitted(id,'revoke'));
CREATE POLICY fixed_voice_enrolment_device_lock ON public.voice_installations FOR UPDATE TO nessie_auth_broker_owner
 USING(organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId' AND security.original_voice_human_source() IS NOT NULL)
 WITH CHECK(false);

CREATE FUNCTION security.auth_register_voice_installation(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $register$
DECLARE c jsonb:=security.require_control(input,'auth_register_voice_installation','nessie_auth_control');
 p jsonb:=input-'_controlAssertion'; s jsonb; expiry timestamptz; device_id uuid:=public.gen_random_uuid(); result jsonb;
BEGIN
 IF p-ARRAY['platform','label']<>'{}'::jsonb OR p->>'platform' NOT IN ('web','ios','android')
  OR jsonb_typeof(p->'platform') IS DISTINCT FROM 'string'
  OR p ? 'label' AND (jsonb_typeof(p->'label') IS DISTINCT FROM 'string' OR length(p->>'label') NOT BETWEEN 1 AND 120) THEN
  RAISE EXCEPTION 'Original voice device registration refused' USING ERRCODE='42501'; END IF;
 expiry:=security.lock_original_voice_enrolment_source();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:voice-installations:'||(c->>'organizationId')||':'||(c->>'principalId'),0));
 expiry:=LEAST(expiry,security.lock_original_voice_enrolment_source()); s:=security.original_voice_human_source();
 IF expiry<=clock_timestamp() THEN RAISE EXCEPTION 'Original voice device source expired' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM public.voice_installations WHERE organization_id=(c->>'organizationId')::uuid
   AND user_id=(c->>'principalId')::uuid AND revoked_at IS NULL)>=6 THEN
  RETURN '{"status":"limit"}'::jsonb; END IF;
 INSERT INTO security.voice_installation_producers(installation_id,operation,source_control,source_session_digest,backend_pid,full_xid,expires_at)
 VALUES(device_id,'register',c,s->>'evidence_digest',pg_backend_pid(),pg_current_xact_id()::text,expiry);
 INSERT INTO public.voice_installations(id,organization_id,user_id,platform,label)
 VALUES(device_id,(c->>'organizationId')::uuid,(c->>'principalId')::uuid,(p->>'platform')::public."VoiceInstallationPlatform",p->>'label');
 SELECT jsonb_build_object('status','registered','installation',jsonb_build_object('id',i.id,
  'organizationId',i.organization_id,'userId',i.user_id,'platform',i.platform,'label',i.label,'revokedAt',i.revoked_at,
  'createdAt',i.created_at AT TIME ZONE 'UTC','lastSeenAt',i.last_seen_at AT TIME ZONE 'UTC')) INTO result
  FROM public.voice_installations i WHERE i.id=device_id;
 IF result IS NULL OR security.lock_original_voice_enrolment_source()<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original voice device source expired' USING ERRCODE='42501'; END IF;
 RETURN result;
END $register$;
ALTER FUNCTION security.auth_register_voice_installation(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_register_voice_installation(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_register_voice_installation(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_revoke_own_voice_installation(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $revoke$
DECLARE c jsonb:=security.require_control(input,'auth_revoke_own_voice_installation','nessie_auth_control');
 p jsonb:=input-'_controlAssertion'; s jsonb; expiry timestamptz; device_id uuid;
BEGIN
 IF p-ARRAY['installationId']<>'{}'::jsonb OR jsonb_typeof(p->'installationId') IS DISTINCT FROM 'string'
  OR p->>'installationId' !~ '^[0-9a-f-]{36}$' THEN
  RAISE EXCEPTION 'Original voice device revocation refused' USING ERRCODE='42501'; END IF;
 expiry:=security.lock_original_voice_enrolment_source(); s:=security.original_voice_human_source();
 SELECT i.id INTO device_id FROM public.voice_installations i WHERE i.id=(p->>'installationId')::uuid
  AND i.organization_id=(c->>'organizationId')::uuid AND i.user_id=(c->>'principalId')::uuid AND i.revoked_at IS NULL FOR UPDATE;
 IF security.lock_original_voice_enrolment_source()<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original voice device source expired' USING ERRCODE='42501'; END IF;
 IF device_id IS NULL THEN RETURN '{"revoked":false}'::jsonb; END IF;
 INSERT INTO security.voice_installation_producers(installation_id,operation,source_control,source_session_digest,backend_pid,full_xid,expires_at)
 VALUES(device_id,'revoke',c,s->>'evidence_digest',pg_backend_pid(),pg_current_xact_id()::text,expiry);
 UPDATE public.voice_installations SET revoked_at=clock_timestamp()::timestamp(3) WHERE id=device_id AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original voice device revocation refused' USING ERRCODE='42501'; END IF;
 RETURN '{"revoked":true}'::jsonb;
END $revoke$;
ALTER FUNCTION security.auth_revoke_own_voice_installation(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_revoke_own_voice_installation(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_revoke_own_voice_installation(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.original_voice_device_reader() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $reader$
DECLARE c jsonb:=security.current_control(); b jsonb;
BEGIN
 IF c IS NULL OR c->>'operation' IS DISTINCT FROM 'auth_read_own_voice_installation'
  OR (c->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN NULL; END IF;
 IF c->>'kind'='interactive_session' THEN RETURN security.original_voice_human_source(); END IF;
 IF c->>'kind' IS DISTINCT FROM 'credential_authority' OR c->>'issuerId' IS DISTINCT FROM 'voice_credential'
  THEN RETURN NULL; END IF;
 b:=security.credential_source_metadata(jsonb_build_object('authorityKind','voice_credential','principalKind','user',
  'authorityRef',c->>'authorityRef','authorityFence',c->>'authorityFence','principalId',c->>'principalId',
  'subjectVersion',c->>'subjectVersion','organizationId',c->>'organizationId','teamId',c->>'teamId',
  'externalOrganizationId',c->>'externalOrganizationId','externalTeamId',c->>'externalTeamId'));
 IF b IS NULL OR b->>'credential_token_hash' IS DISTINCT FROM c->>'evidenceDigest'
  OR b->>'uoa_subject' IS DISTINCT FROM c->>'uoaSubject' OR b->>'uoa_token_version' IS DISTINCT FROM c->>'uoaTokenVersion'
  OR (b->>'expires_at')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN b;
END $reader$;
ALTER FUNCTION security.original_voice_device_reader() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_device_reader() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_device_reader() TO nessie_auth_broker_owner;
CREATE POLICY fixed_original_voice_device_read ON public.voice_installations FOR SELECT TO nessie_auth_broker_owner
 USING(organization_id::text=security.current_control()->>'organizationId'
  AND user_id::text=security.current_control()->>'principalId'
  AND id::text=security.original_voice_device_reader()->>'original_voice_installation_id');

CREATE FUNCTION security.auth_read_own_voice_installation(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $read$
DECLARE c jsonb:=security.require_control(input,'auth_read_own_voice_installation','nessie_auth_control');
 p jsonb:=input-'_controlAssertion'; b jsonb; result jsonb;
BEGIN
 IF p-ARRAY['installationId']<>'{}'::jsonb OR jsonb_typeof(p->'installationId') IS DISTINCT FROM 'string'
  OR p->>'installationId' !~ '^[0-9a-f-]{36}$' THEN
  RAISE EXCEPTION 'Original voice device read refused' USING ERRCODE='42501'; END IF;
 b:=security.original_voice_device_reader();
 IF b IS NULL OR c->>'kind'='credential_authority'
  AND b->>'original_voice_installation_id' IS DISTINCT FROM p->>'installationId' THEN RETURN NULL; END IF;
 SELECT jsonb_build_object('id',i.id,'organizationId',i.organization_id,'userId',i.user_id,
  'platform',i.platform,'label',i.label,'revokedAt',i.revoked_at AT TIME ZONE 'UTC',
  'createdAt',i.created_at AT TIME ZONE 'UTC','lastSeenAt',i.last_seen_at AT TIME ZONE 'UTC') INTO result
 FROM public.voice_installations i WHERE i.id=(p->>'installationId')::uuid
  AND i.organization_id=(c->>'organizationId')::uuid AND i.user_id=(c->>'principalId')::uuid;
 IF security.original_voice_device_reader() IS DISTINCT FROM b THEN RETURN NULL; END IF;
 RETURN result;
END $read$;
ALTER FUNCTION security.auth_read_own_voice_installation(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_read_own_voice_installation(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_read_own_voice_installation(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.recheck_original_voice_installation_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE s jsonb;
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text
  OR NEW.source_control IS DISTINCT FROM security.current_control()
  OR security.lock_original_voice_enrolment_source()<=clock_timestamp() OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original voice device commit refused' USING ERRCODE='42501'; END IF;
 s:=security.original_voice_human_source();
 IF s->>'evidence_digest' IS DISTINCT FROM NEW.source_session_digest THEN
  RAISE EXCEPTION 'Original voice device commit refused' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_original_voice_installation_commit() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.recheck_original_voice_installation_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_voice_installation_commit AFTER INSERT ON security.voice_installation_producers
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_voice_installation_commit();

-- Provisioning locks its original issuer and device before the serving writer
-- can hold any old credential. The only result is the fixed native expiry.
CREATE FUNCTION security.lock_original_voice_provisioning_device(device_id uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $device$
DECLARE s jsonb:=security.require_team_scope(); f jsonb:=security.verified_team_frame(); original jsonb; current_source jsonb;
 key_expiry timestamptz;
BEGIN
 IF s->>'authorityKind' IS DISTINCT FROM 'human_session' OR s->>'principalKind' IS DISTINCT FROM 'user' THEN
  RAISE EXCEPTION 'Original voice provisioning source refused' USING ERRCODE='42501'; END IF;
 original:=security.session_source_metadata(s);
 IF original IS NULL THEN RAISE EXCEPTION 'Original voice provisioning source refused' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM security.scope_deployments WHERE singleton AND active FOR SHARE;
 SELECT expires_at INTO key_expiry FROM security.scope_signing_keys
  WHERE key_id=f->>20 AND revoked_at IS NULL AND not_before<=clock_timestamp() FOR SHARE;
 PERFORM 1 FROM public.organizations WHERE id=(s->>'organizationId')::uuid FOR SHARE;
 PERFORM 1 FROM public.teams WHERE id=(s->>'teamId')::uuid FOR SHARE;
 PERFORM 1 FROM public.users WHERE id=(s->>'principalId')::uuid FOR SHARE;
 PERFORM 1 FROM public.auth_sessions WHERE id=(s->>'authorityRef')::uuid FOR SHARE;
 PERFORM 1 FROM security.session_authority_bindings WHERE session_id=(s->>'authorityRef')::uuid
  AND scope_generation=(s->>'authorityFence')::bigint FOR SHARE;
 IF original->>'uoa_subject' IS NULL THEN
  PERFORM 1 FROM public.organization_members WHERE organization_id=(s->>'organizationId')::uuid
   AND user_id=(s->>'principalId')::uuid AND deactivated_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original voice provisioning source refused' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.team_members WHERE team_id=(s->>'teamId')::uuid AND user_id=(s->>'principalId')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original voice provisioning source refused' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM 1 FROM public.voice_installations WHERE id=device_id AND organization_id=(s->>'organizationId')::uuid
  AND user_id=(s->>'principalId')::uuid AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original voice provisioning device refused' USING ERRCODE='42501'; END IF;
 current_source:=security.session_source_metadata(s);
 IF current_source IS DISTINCT FROM original OR key_expiry IS NULL OR key_expiry<=clock_timestamp()
  OR (original->>'expires_at')::timestamptz<=clock_timestamp()
  OR to_timestamp((s->>'expiresAt')::numeric/1000)<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original voice provisioning clock expired' USING ERRCODE='42501'; END IF;
 RETURN LEAST(clock_timestamp()+interval '2 hours',(original->>'expires_at')::timestamptz);
END $device$;
ALTER FUNCTION security.lock_original_voice_provisioning_device(uuid) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.lock_original_voice_provisioning_device(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_original_voice_provisioning_device(uuid) TO nessie_runtime;

CREATE FUNCTION security.recheck_original_voice_credential_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $credential$
DECLARE s jsonb; b jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NULL; END IF;
 s:=security.require_team_scope();
 PERFORM security.lock_original_voice_provisioning_device(NEW.installation_id);
 b:=security.credential_source_metadata(jsonb_build_object('authorityKind','voice_credential','principalKind','user',
  'authorityRef',NEW.id,'authorityFence',s->>'subjectVersion','principalId',s->>'principalId',
  'subjectVersion',s->>'subjectVersion','organizationId',s->>'organizationId','teamId',s->>'teamId',
  'externalOrganizationId',s->>'externalOrganizationId','externalTeamId',s->>'externalTeamId'));
 IF b IS NULL OR b->>'original_session_id' IS DISTINCT FROM s->>'authorityRef'
  OR b->>'original_scope_generation' IS DISTINCT FROM s->>'authorityFence'
  OR b->>'credential_token_hash' IS DISTINCT FROM NEW.token_hash
  OR (b->>'expires_at')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original voice credential commit refused' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $credential$;
ALTER FUNCTION security.recheck_original_voice_credential_commit() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.recheck_original_voice_credential_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_voice_credential_commit AFTER INSERT ON public.voice_device_credentials
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_voice_credential_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('original_voice_human_source','lock_original_voice_enrolment_source','original_voice_installation_write_permitted',
  'auth_register_voice_installation','auth_revoke_own_voice_installation','recheck_original_voice_installation_commit',
  'original_voice_device_reader','auth_read_own_voice_installation','lock_original_voice_provisioning_device',
  'recheck_original_voice_credential_commit');
SELECT security.record_table_contracts('security',ARRAY['voice_installation_producers']);
SELECT security.record_table_contracts('public',ARRAY['voice_installations','voice_device_credentials','organization_members','team_members']);
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname='require_team_scope' AND r.schema_name=n.nspname
 AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
