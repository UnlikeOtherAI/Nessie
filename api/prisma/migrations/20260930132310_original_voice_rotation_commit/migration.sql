-- This command runs only in an explicitly admitted original-human serving
-- transaction. Its source intent originated from the actual old native bearer.
GRANT UPDATE(id) ON public.auth_sessions,public.users,public.organizations,public.teams,
 public.voice_installations,public.voice_device_credentials TO nessie_scope_verifier;
CREATE POLICY voice_rotation_session_lock ON public.auth_sessions FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
CREATE POLICY voice_rotation_person_lock ON public.users FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
CREATE POLICY voice_rotation_org_lock ON public.organizations FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
CREATE POLICY voice_rotation_team_lock ON public.teams FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
CREATE POLICY voice_rotation_device_lock ON public.voice_installations FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
CREATE POLICY voice_rotation_credential_lock ON public.voice_device_credentials FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(session_id) ON security.session_authority_bindings TO nessie_scope_verifier;
CREATE POLICY voice_rotation_binding_lock ON security.session_authority_bindings FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(credential_id) ON security.credential_authority_bindings TO nessie_scope_verifier;
CREATE POLICY voice_rotation_credential_binding_lock ON security.credential_authority_bindings FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON security.voice_rotation_intents TO nessie_scope_verifier;
CREATE POLICY voice_rotation_intent_lock ON security.voice_rotation_intents FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(singleton) ON security.scope_deployments TO nessie_scope_verifier;
CREATE POLICY voice_rotation_deployment_lock ON security.scope_deployments FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(key_id) ON security.scope_signing_keys TO nessie_scope_verifier;
CREATE POLICY voice_rotation_signer_lock ON security.scope_signing_keys FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT SELECT(id,organization_id,user_id,role,deactivated_at),UPDATE(id) ON public.organization_members TO nessie_scope_verifier;
GRANT SELECT(id,team_id,user_id,role),UPDATE(id) ON public.team_members TO nessie_scope_verifier;
CREATE POLICY voice_rotation_local_org_membership ON public.organization_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND organization_id::text=security.verified_scope()->>'organizationId'
  AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY voice_rotation_local_team_membership ON public.team_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND team_id::text=security.verified_scope()->>'teamId'
  AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY voice_rotation_local_org_lock ON public.organization_members FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
CREATE POLICY voice_rotation_local_team_lock ON public.team_members FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);

CREATE FUNCTION security.original_voice_rotation_pins(intent_id uuid,intent_fence text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $pins$
DECLARE i security.voice_rotation_intents; s jsonb:=security.require_team_scope(); f jsonb:=security.verified_team_frame();
 original jsonb; current_binding jsonb; old record; signing record; expiry timestamptz;
BEGIN
 SELECT a.* INTO i FROM security.voice_rotation_intents a WHERE a.id=intent_id AND a.fence=intent_fence FOR UPDATE;
 IF i.id IS NULL OR s->>'authorityKind' IS DISTINCT FROM 'human_session' OR s->>'principalKind' IS DISTINCT FROM 'user'
  OR s->>'principalId' IS DISTINCT FROM i.original_binding->>'principal_id'
  OR s->>'subjectVersion' IS DISTINCT FROM i.original_binding->>'subject_version'
  OR s->>'organizationId' IS DISTINCT FROM i.original_binding->>'organization_id'
  OR s->>'teamId' IS DISTINCT FROM i.original_binding->>'team_id'
  OR s->>'authorityRef' IS DISTINCT FROM i.original_binding->>'original_session_id'
  OR s->>'authorityFence' IS DISTINCT FROM i.original_binding->>'original_scope_generation'
  OR s->>'externalOrganizationId' IS DISTINCT FROM i.original_binding->>'external_org_id'
  OR s->>'externalTeamId' IS DISTINCT FROM i.original_binding->>'external_team_id'
  OR i.consumed_at IS NOT NULL AND (i.consumer_backend_pid<>pg_backend_pid()
    OR i.consumer_full_xid<>pg_current_xact_id()::text) THEN
  RAISE EXCEPTION 'Original native renewal source refused' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM security.scope_deployments WHERE singleton AND active FOR SHARE;
 SELECT expires_at,not_before,revoked_at INTO signing FROM security.scope_signing_keys WHERE key_id=f->>20 FOR SHARE;
 PERFORM 1 FROM public.organizations WHERE id=(s->>'organizationId')::uuid FOR SHARE;
 PERFORM 1 FROM public.teams WHERE id=(s->>'teamId')::uuid AND organization_id=(s->>'organizationId')::uuid FOR SHARE;
 PERFORM 1 FROM public.users WHERE id=(s->>'principalId')::uuid FOR SHARE;
 PERFORM 1 FROM public.auth_sessions WHERE id=(s->>'authorityRef')::uuid FOR SHARE;
 PERFORM 1 FROM security.session_authority_bindings
  WHERE session_id=(s->>'authorityRef')::uuid AND scope_generation=(s->>'authorityFence')::bigint FOR SHARE;
 PERFORM 1 FROM public.voice_installations WHERE id=(i.original_binding->>'original_voice_installation_id')::uuid
  AND organization_id=(s->>'organizationId')::uuid AND user_id=(s->>'principalId')::uuid AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original native renewal source refused' USING ERRCODE='42501'; END IF;
 IF i.original_binding->>'uoa_subject' IS NULL THEN
  PERFORM 1 FROM public.organization_members WHERE organization_id=(s->>'organizationId')::uuid
   AND user_id=(s->>'principalId')::uuid AND deactivated_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original native renewal source refused' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.team_members WHERE team_id=(s->>'teamId')::uuid AND user_id=(s->>'principalId')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original native renewal source refused' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT c.id,c.organization_id,c.team_id,c.user_id,c.project_id,c.installation_id,c.token_hash,c.session_id,
  c.token_version,c.expires_at,c.revoked_at,c.isolation_state INTO old
  FROM public.voice_device_credentials c WHERE c.id=i.credential_id FOR UPDATE;
 SELECT to_jsonb(b) INTO current_binding FROM security.credential_authority_bindings b
  WHERE b.credential_kind='voice_credential' AND b.credential_id=i.credential_id FOR SHARE;
 original:=security.session_source_metadata(s);
 IF original IS NULL OR original->>'evidence_digest' IS DISTINCT FROM i.original_session_digest
  OR original->>'uoa_subject' IS DISTINCT FROM i.original_binding->>'uoa_subject'
  OR original->>'uoa_token_version' IS DISTINCT FROM i.original_binding->>'uoa_token_version'
  OR original->>'provider_id' IS DISTINCT FROM i.original_binding->>'provider_id'
  OR current_binding IS DISTINCT FROM i.original_binding OR old.id IS NULL
  OR old.user_id::text IS DISTINCT FROM s->>'principalId' OR old.organization_id::text IS DISTINCT FROM s->>'organizationId'
  OR old.team_id::text IS DISTINCT FROM s->>'teamId' OR old.token_version::text IS DISTINCT FROM s->>'subjectVersion'
  OR old.project_id::text IS DISTINCT FROM i.original_binding->>'original_project_id'
  OR old.installation_id::text IS DISTINCT FROM i.original_binding->>'original_voice_installation_id'
  OR old.session_id IS DISTINCT FROM s->>'authorityRef' OR old.isolation_state IS DISTINCT FROM 'active'
  OR old.token_hash IS DISTINCT FROM i.credential_token_hash
  OR (i.consumed_at IS NULL AND old.revoked_at IS NOT NULL)
  OR (i.consumed_at IS NOT NULL AND old.revoked_at IS DISTINCT FROM i.consumed_at::timestamp(3)) THEN
  RAISE EXCEPTION 'Original native renewal source refused' USING ERRCODE='42501'; END IF;
 expiry:=LEAST(i.expires_at,to_timestamp((i.issuing_control->>'expiresAt')::numeric/1000),
  (i.original_binding->>'expires_at')::timestamptz,(original->>'expires_at')::timestamptz,
  old.expires_at::timestamptz,to_timestamp((s->>'expiresAt')::numeric/1000),signing.expires_at);
 IF expiry IS NULL OR expiry<=clock_timestamp() OR signing.expires_at IS NULL
  OR signing.not_before>clock_timestamp() OR signing.revoked_at IS NOT NULL THEN
  RAISE EXCEPTION 'Original native renewal clock expired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $pins$;
ALTER FUNCTION security.original_voice_rotation_pins(uuid,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_rotation_pins(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_rotation_pins(uuid,text) TO nessie_auth_broker_owner;

-- No public table access is granted to a serving role. These owner-only column
-- grants are usable solely for the exact consumed intent in this native xid.
CREATE FUNCTION security.original_voice_rotation_write_permitted(row_data jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
DECLARE s jsonb:=security.verified_scope(); i security.voice_rotation_intents;
BEGIN
 IF s IS NULL OR s->>'authorityKind' IS DISTINCT FROM 'human_session' OR s->>'principalKind' IS DISTINCT FROM 'user'
  THEN RETURN false; END IF;
 SELECT a.* INTO i FROM security.voice_rotation_intents a WHERE a.consumer_backend_pid=pg_backend_pid()
  AND a.consumer_full_xid=pg_current_xact_id()::text AND a.consumed_at IS NOT NULL
  AND row_data->>'id' IN (a.credential_id::text,a.successor_id::text);
 RETURN i.id IS NOT NULL AND i.expires_at>clock_timestamp()
  AND s->>'authorityRef'=i.original_binding->>'original_session_id'
  AND s->>'authorityFence'=i.original_binding->>'original_scope_generation'
  AND s->>'subjectVersion'=i.original_binding->>'subject_version'
  AND s->>'principalId'=i.original_binding->>'principal_id'
  AND s->>'organizationId'=i.original_binding->>'organization_id' AND s->>'teamId'=i.original_binding->>'team_id'
  AND row_data->>'organization_id'=s->>'organizationId' AND row_data->>'team_id'=s->>'teamId'
  AND row_data->>'user_id'=s->>'principalId' AND row_data->>'token_version'=s->>'subjectVersion'
  AND row_data->>'session_id'=s->>'authorityRef'
  AND row_data->>'installation_id'=i.original_binding->>'original_voice_installation_id'
  AND row_data->>'project_id'=i.original_binding->>'original_project_id'
  AND row_data->>'isolation_state'='active'
  AND ((row_data->>'id'=i.credential_id::text AND row_data->>'token_hash'=i.credential_token_hash)
    OR (row_data->>'id'=i.successor_id::text AND row_data->>'token_hash'=i.successor_token_hash));
END $permit$;
ALTER FUNCTION security.original_voice_rotation_write_permitted(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_voice_rotation_write_permitted(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_voice_rotation_write_permitted(jsonb) TO nessie_auth_broker_owner;
GRANT EXECUTE ON FUNCTION security.require_team_scope() TO nessie_auth_broker_owner;
GRANT INSERT(id,organization_id,team_id,user_id,project_id,installation_id,token_hash,session_id,token_version,
 expires_at,isolation_state),UPDATE(revoked_at) ON public.voice_device_credentials TO nessie_auth_broker_owner;
CREATE POLICY fixed_voice_rotation_read ON public.voice_device_credentials FOR SELECT TO nessie_auth_broker_owner
 USING(security.original_voice_rotation_write_permitted(to_jsonb(voice_device_credentials)));
CREATE POLICY fixed_voice_rotation_revoke ON public.voice_device_credentials FOR UPDATE TO nessie_auth_broker_owner
 USING(security.original_voice_rotation_write_permitted(to_jsonb(voice_device_credentials)))
 WITH CHECK(security.original_voice_rotation_write_permitted(to_jsonb(voice_device_credentials)));
CREATE POLICY fixed_voice_rotation_successor ON public.voice_device_credentials FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.original_voice_rotation_write_permitted(to_jsonb(voice_device_credentials)));

CREATE FUNCTION security.consume_original_voice_rotation(intent_id uuid,intent_fence text,successor_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $consume$
DECLARE i security.voice_rotation_intents; original jsonb; successor_expiry timestamptz;
BEGIN
 IF successor_digest !~ '^[0-9a-f]{64}$' OR successor_digest IS NULL OR intent_fence !~ '^[0-9a-f]{64}$'
  OR intent_fence IS NULL THEN RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 SELECT a.* INTO i FROM security.voice_rotation_intents a WHERE a.id=intent_id AND a.fence=intent_fence FOR UPDATE;
 IF i.id IS NULL OR i.consumed_at IS NOT NULL OR successor_digest=i.credential_token_hash THEN
  RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 PERFORM security.original_voice_rotation_pins(i.id,i.fence);
 original:=security.session_source_metadata(security.require_team_scope());
 successor_expiry:=LEAST(clock_timestamp()+interval '2 hours',(original->>'expires_at')::timestamptz);
 UPDATE security.voice_rotation_intents SET consumed_at=date_trunc('milliseconds',clock_timestamp()),
  consumer_backend_pid=pg_backend_pid(),consumer_full_xid=pg_current_xact_id()::text,
  successor_id=public.gen_random_uuid(),successor_token_hash=successor_digest
  WHERE id=i.id AND consumed_at IS NULL RETURNING * INTO i;
 UPDATE public.voice_device_credentials SET revoked_at=i.consumed_at::timestamp(3)
  WHERE id=i.credential_id AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original native renewal refused' USING ERRCODE='42501'; END IF;
 INSERT INTO public.voice_device_credentials(id,organization_id,team_id,user_id,project_id,installation_id,
  token_hash,session_id,token_version,expires_at,isolation_state)
 VALUES(i.successor_id,(i.original_binding->>'organization_id')::uuid,(i.original_binding->>'team_id')::uuid,
  (i.original_binding->>'principal_id')::uuid,(i.original_binding->>'original_project_id')::uuid,
  (i.original_binding->>'original_voice_installation_id')::uuid,i.successor_token_hash,
  i.original_binding->>'original_session_id',(i.original_binding->>'subject_version')::integer,
  successor_expiry::timestamp(3),'active');
 PERFORM security.original_voice_rotation_pins(i.id,i.fence);
 RETURN jsonb_build_object('id',i.successor_id,'organizationId',i.original_binding->>'organization_id',
  'teamId',i.original_binding->>'team_id','userId',i.original_binding->>'principal_id',
  'projectId',i.original_binding->>'original_project_id','tokenVersion',(i.original_binding->>'subject_version')::integer,
  'expiresAt',successor_expiry::timestamp(3) AT TIME ZONE 'UTC',
  'installationId',i.original_binding->>'original_voice_installation_id',
  'sessionId',i.original_binding->>'original_session_id','selectionGeneration',i.original_binding->>'original_scope_generation');
END $consume$;
ALTER FUNCTION security.consume_original_voice_rotation(uuid,text,text) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.consume_original_voice_rotation(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.consume_original_voice_rotation(uuid,text,text) TO nessie_runtime;

CREATE FUNCTION security.recheck_original_voice_rotation_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $commit$
DECLARE b jsonb; s jsonb:=security.require_team_scope();
BEGIN
 IF NEW.consumed_at IS NULL THEN RETURN NULL; END IF;
 IF NEW.consumer_backend_pid<>pg_backend_pid() OR NEW.consumer_full_xid<>pg_current_xact_id()::text THEN
  RAISE EXCEPTION 'Original native renewal commit refused' USING ERRCODE='42501'; END IF;
 PERFORM security.original_voice_rotation_pins(NEW.id,NEW.fence);
 b:=security.credential_source_metadata(jsonb_build_object('authorityKind','voice_credential','principalKind','user',
  'authorityRef',NEW.successor_id,'authorityFence',s->>'subjectVersion','principalId',s->>'principalId',
  'subjectVersion',s->>'subjectVersion','organizationId',s->>'organizationId','teamId',s->>'teamId',
  'externalOrganizationId',s->>'externalOrganizationId','externalTeamId',s->>'externalTeamId'));
 IF b IS NULL OR b->>'credential_token_hash' IS DISTINCT FROM NEW.successor_token_hash
  OR b->>'original_session_id' IS DISTINCT FROM s->>'authorityRef'
  OR b->>'original_scope_generation' IS DISTINCT FROM s->>'authorityFence'
  OR b->>'original_project_id' IS DISTINCT FROM NEW.original_binding->>'original_project_id'
  OR b->>'original_voice_installation_id' IS DISTINCT FROM NEW.original_binding->>'original_voice_installation_id'
  OR (b->>'expires_at')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original native renewal commit refused' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_original_voice_rotation_commit() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.recheck_original_voice_rotation_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_voice_rotation_commit AFTER UPDATE ON security.voice_rotation_intents
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_voice_rotation_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('original_voice_rotation_pins','original_voice_rotation_write_permitted','consume_original_voice_rotation',
  'recheck_original_voice_rotation_commit');
SELECT security.record_table_contracts('public',ARRAY['auth_sessions','users','organizations','teams',
 'voice_installations','voice_device_credentials','organization_members','team_members']);
SELECT security.record_table_contracts('security',ARRAY['voice_rotation_intents','credential_authority_bindings',
 'session_authority_bindings','scope_deployments','scope_signing_keys']);
