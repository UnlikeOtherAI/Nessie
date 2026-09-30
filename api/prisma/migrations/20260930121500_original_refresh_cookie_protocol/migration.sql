-- A relying-party cookie grants only its originally issued SID, generation and
-- real Team. Historical cookies without this source remain sealed.
CREATE TABLE security.refresh_cookie_bindings (
 token_id uuid PRIMARY KEY REFERENCES public.refresh_tokens(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE CHECK(token_hash~'^[0-9a-f]{64}$'),
 session_id uuid NOT NULL REFERENCES public.auth_sessions(id), scope_generation bigint NOT NULL CHECK(scope_generation>=0),
 principal_id uuid NOT NULL REFERENCES public.users(id), subject_version bigint NOT NULL CHECK(subject_version>=0),
 organization_id uuid NOT NULL, team_id uuid NOT NULL,
 external_org_id text,external_team_id text,uoa_subject text,uoa_token_version bigint,
 provider_id text NOT NULL,provider_type text NOT NULL CONSTRAINT refresh_cookie_provider_kind
  CHECK(provider_type IN ('local-bootstrap','uoa')),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id),
 CHECK((external_org_id IS NULL)=(external_team_id IS NULL)),
 CHECK((uoa_subject IS NULL)=(uoa_token_version IS NULL)),
 CONSTRAINT refresh_cookie_local_provider CHECK((provider_type='local-bootstrap')=(uoa_subject IS NULL))
);
CREATE TABLE security.refresh_cookie_use_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fence text NOT NULL CHECK(fence~'^[0-9a-f]{64}$'),
 token_id uuid NOT NULL REFERENCES security.refresh_cookie_bindings(token_id) ON DELETE CASCADE,
 family_id uuid NOT NULL,token_hash text NOT NULL CHECK(token_hash~'^[0-9a-f]{64}$'),
 expires_at timestamptz NOT NULL,consumed_at timestamptz,
 successor_token_id uuid REFERENCES security.refresh_cookie_bindings(token_id),
 created_at timestamptz NOT NULL DEFAULT now(),CHECK(expires_at>created_at),
 CHECK((consumed_at IS NULL)=(successor_token_id IS NULL))
);
DO $tables$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['refresh_cookie_bindings','refresh_cookie_use_receipts'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT ON security.%I TO nessie_auth_broker_owner',table_name);
  EXECUTE format('GRANT SELECT ON security.%I TO nessie_scope_verifier',table_name);
  EXECUTE format('CREATE POLICY fixed_cookie_auth ON security.%I TO nessie_auth_broker_owner USING(true) WITH CHECK(true)',table_name);
  EXECUTE format('CREATE POLICY original_cookie_source ON security.%I FOR SELECT TO nessie_scope_verifier USING(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',table_name,'table','PRIVATE_AUTHORITY');
 END LOOP;
END $tables$;
GRANT UPDATE(consumed_at,successor_token_id) ON security.refresh_cookie_use_receipts TO nessie_auth_broker_owner;
GRANT SELECT(token_hash,replaced_by_id,replay_protected_until,user_agent,client_type,created_at)
 ON public.refresh_tokens TO nessie_auth_broker_owner;
GRANT INSERT(id,user_id,family_id,session_id,provider_id,provider_type,token_hash,expires_at,user_agent,client_type)
 ON public.refresh_tokens TO nessie_auth_broker_owner;
GRANT UPDATE(revoked_at,replaced_by_id,replay_protected_until) ON public.refresh_tokens TO nessie_auth_broker_owner;
GRANT INSERT(family_id,user_id,provider_id,subject,organization_id,team_id,token_version,config_url,
 refresh_token_hash,refresh_token_ciphertext,refresh_token_iv,refresh_token_auth_tag,refresh_token_expires_at,
 last_local_token_id,updated_at) ON public.uoa_session_credentials TO nessie_auth_broker_owner;
GRANT UPDATE(last_local_token_id,updated_at) ON public.uoa_session_credentials TO nessie_auth_broker_owner;
CREATE POLICY fixed_cookie_rows ON public.refresh_tokens FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_inspect_credential','auth_rotate_refresh_family'));
CREATE POLICY fixed_cookie_issue ON public.refresh_tokens FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_rotate_refresh_family'
  AND security.current_control()->>'kind'='interactive_session'
  AND user_id::text=security.current_control()->>'principalId' AND session_id::text=security.current_control()->>'authorityRef');
CREATE POLICY fixed_cookie_rotate ON public.refresh_tokens FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_inspect_credential','auth_rotate_refresh_family'))
 WITH CHECK(security.current_control()->>'operation' IN ('auth_inspect_credential','auth_rotate_refresh_family'));
CREATE POLICY fixed_cookie_theft_revoke ON public.auth_sessions FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_inspect_credential'
  AND security.current_control()->>'kind'='credential_bearer'
  AND security.current_control()->>'issuerId'='nessie.refresh.bearer.v1'
  AND EXISTS(SELECT 1 FROM security.refresh_cookie_bindings b
   WHERE b.token_hash=security.current_control()->>'evidenceDigest' AND b.session_id=auth_sessions.id
    AND b.principal_id=auth_sessions.user_id AND b.scope_generation=auth_sessions.scope_generation))
 WITH CHECK(security.current_control()->>'operation'='auth_inspect_credential'
  AND security.current_control()->>'issuerId'='nessie.refresh.bearer.v1');
CREATE POLICY fixed_cookie_session_lookup ON public.auth_sessions FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_inspect_credential'
  AND security.current_control()->>'kind'='credential_bearer'
  AND security.current_control()->>'issuerId'='nessie.refresh.bearer.v1'
  AND EXISTS(SELECT 1 FROM security.refresh_cookie_bindings b
   WHERE b.token_hash=security.current_control()->>'evidenceDigest' AND b.session_id=auth_sessions.id
    AND b.principal_id=auth_sessions.user_id AND b.scope_generation=auth_sessions.scope_generation));
-- PostgreSQL row locks also evaluate UPDATE policies. Only this original
-- session may be locked while its family's fixed cookie operation executes.
CREATE POLICY fixed_cookie_source_lock ON public.auth_sessions FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_rotate_refresh_family'
  AND security.current_control()->>'kind'='interactive_session'
  AND id::text=security.current_control()->>'authorityRef'
  AND user_id::text=security.current_control()->>'principalId'
  AND scope_generation::text=security.current_control()->>'authorityFence' AND revoked_at IS NULL)
 WITH CHECK(security.current_control()->>'operation'='auth_rotate_refresh_family'
  AND id::text=security.current_control()->>'authorityRef'
  AND user_id::text=security.current_control()->>'principalId'
  AND scope_generation::text=security.current_control()->>'authorityFence');
CREATE POLICY fixed_cookie_family_read ON public.uoa_session_credentials FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_inspect_credential','auth_rotate_refresh_family'));
CREATE POLICY fixed_cookie_family_issue ON public.uoa_session_credentials FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_rotate_refresh_family'
  AND user_id::text=security.current_control()->>'principalId'
  AND subject=security.current_control()->>'uoaSubject'
  AND organization_id=security.current_control()->>'externalOrganizationId'
  AND team_id=security.current_control()->>'externalTeamId'
  AND token_version::text=security.current_control()->>'uoaTokenVersion');
CREATE POLICY fixed_cookie_family_head ON public.uoa_session_credentials FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_rotate_refresh_family'
  AND user_id::text=security.current_control()->>'principalId')
 WITH CHECK(security.current_control()->>'operation'='auth_rotate_refresh_family'
  AND user_id::text=security.current_control()->>'principalId');
GRANT SELECT(id,user_id,family_id,session_id,provider_id,provider_type,token_hash,expires_at,revoked_at,
 replaced_by_id,replay_protected_until) ON public.refresh_tokens TO nessie_scope_verifier;
GRANT SELECT(family_id,user_id,provider_id,subject,organization_id,team_id,token_version,last_local_token_id,
 refresh_token_expires_at) ON public.uoa_session_credentials TO nessie_scope_verifier;
CREATE POLICY original_cookie_metadata ON public.refresh_tokens FOR SELECT TO nessie_scope_verifier
 USING(security.current_control()->>'operation' IN ('auth_inspect_credential','auth_rotate_refresh_family'));
CREATE POLICY original_cookie_metadata ON public.uoa_session_credentials FOR SELECT TO nessie_scope_verifier
 USING(security.current_control()->>'operation' IN ('auth_inspect_credential','auth_rotate_refresh_family'));
CREATE POLICY original_cookie_local_role ON public.organization_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.refresh_cookie_bindings b
  WHERE b.token_hash=security.current_control()->>'evidenceDigest' AND b.uoa_subject IS NULL
   AND b.organization_id=organization_members.organization_id AND b.principal_id=organization_members.user_id));
CREATE POLICY original_cookie_local_role ON public.team_members FOR SELECT TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.refresh_cookie_bindings b
  WHERE b.token_hash=security.current_control()->>'evidenceDigest' AND b.uoa_subject IS NULL
   AND b.team_id=team_members.team_id AND b.principal_id=team_members.user_id));

CREATE FUNCTION security.original_refresh_cookie_source(token_hash text,receipt_id uuid DEFAULT NULL,
 receipt_fence text DEFAULT NULL,permit_retired boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE control jsonb:=security.current_control(); binding security.refresh_cookie_bindings;
 presented record; head record; next_binding security.refresh_cookie_bindings; lease security.refresh_cookie_use_receipts;
 source security.session_authority_bindings; organization_role text;team_role text;steps integer:=0;
BEGIN
 IF control IS NULL OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
  RETURN NULL; END IF;
 SELECT b.* INTO binding FROM security.refresh_cookie_bindings b WHERE b.token_hash=original_refresh_cookie_source.token_hash;
 IF binding.token_id IS NULL OR binding.expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
 SELECT b.* INTO source FROM security.session_authority_bindings b
  JOIN public.auth_sessions s ON s.id=b.session_id JOIN public.users u ON u.id=b.principal_id
  JOIN public.teams t ON t.id=b.team_id AND t.organization_id=b.organization_id
  JOIN public.organizations o ON o.id=b.organization_id
  WHERE b.session_id=binding.session_id AND b.scope_generation=binding.scope_generation
   AND b.principal_id=binding.principal_id AND b.subject_version=binding.subject_version
   AND b.organization_id=binding.organization_id AND b.team_id=binding.team_id
   AND b.external_org_id IS NOT DISTINCT FROM binding.external_org_id
   AND b.external_team_id IS NOT DISTINCT FROM binding.external_team_id
   AND b.uoa_subject IS NOT DISTINCT FROM binding.uoa_subject
   AND b.uoa_token_version IS NOT DISTINCT FROM binding.uoa_token_version AND b.provider_id=binding.provider_id
   AND s.user_id=b.principal_id AND s.revoked_at IS NULL AND s.scope_generation=b.scope_generation
   AND s.selected_organization_id=b.organization_id AND s.selected_team_id=b.team_id
   AND u.token_version=b.subject_version AND b.expires_at>clock_timestamp() AND NOT t.system_managed
   AND ((b.uoa_subject IS NOT NULL AND u.uoa_sub=b.uoa_subject AND o.external_org_id=b.external_org_id
    AND t.external_org_id=b.external_org_id AND t.external_team_id=b.external_team_id)
    OR (b.uoa_subject IS NULL AND u.uoa_sub IS NULL AND o.external_org_id IS NULL
     AND t.external_org_id IS NULL AND t.external_team_id IS NULL AND security.local_identity_enabled()));
 IF source.session_id IS NULL THEN RETURN NULL; END IF;
 SELECT r.id,r.family_id,r.user_id,r.session_id,r.provider_id,r.provider_type,r.token_hash,r.expires_at,
  r.revoked_at,r.replaced_by_id,r.replay_protected_until INTO presented FROM public.refresh_tokens r
  WHERE r.id=binding.token_id AND r.token_hash=binding.token_hash AND r.user_id=binding.principal_id
   AND r.session_id=binding.session_id AND r.provider_id=binding.provider_id AND r.provider_type=binding.provider_type
   AND r.expires_at>clock_timestamp();
 IF presented.id IS NULL THEN RETURN NULL; END IF;
 IF receipt_id IS NOT NULL OR receipt_fence IS NOT NULL THEN
  SELECT r.* INTO lease FROM security.refresh_cookie_use_receipts r WHERE r.id=receipt_id AND r.fence=receipt_fence
   AND r.token_id=binding.token_id AND r.token_hash=binding.token_hash AND r.family_id=presented.family_id
   AND r.expires_at>clock_timestamp();
  IF lease.id IS NULL THEN RETURN NULL; END IF;
 ELSIF presented.revoked_at IS NOT NULL AND NOT permit_retired
  AND (presented.replaced_by_id IS NULL OR presented.replay_protected_until IS NULL
   OR presented.replay_protected_until<=clock_timestamp()) THEN RETURN NULL;
 END IF;
 head:=presented;
 LOOP
  EXIT WHEN head.revoked_at IS NULL;
  IF head.replaced_by_id IS NULL OR steps>=32 THEN RETURN NULL; END IF;
  SELECT b.* INTO next_binding FROM security.refresh_cookie_bindings b WHERE b.token_id=head.replaced_by_id;
  IF next_binding.token_id IS NULL OR (to_jsonb(next_binding)-ARRAY['token_id','token_hash','created_at'])
   IS DISTINCT FROM (to_jsonb(binding)-ARRAY['token_id','token_hash','created_at']) THEN RETURN NULL; END IF;
  SELECT r.id,r.family_id,r.user_id,r.session_id,r.provider_id,r.provider_type,r.token_hash,r.expires_at,
   r.revoked_at,r.replaced_by_id,r.replay_protected_until INTO head FROM public.refresh_tokens r
   WHERE r.id=head.replaced_by_id AND r.family_id=presented.family_id AND r.user_id=binding.principal_id
    AND r.session_id=binding.session_id AND r.token_hash=next_binding.token_hash AND r.expires_at>clock_timestamp();
  IF head.id IS NULL THEN RETURN NULL; END IF;
  steps:=steps+1;
 END LOOP;
 IF binding.provider_type='uoa' AND NOT EXISTS(SELECT 1 FROM public.uoa_session_credentials c
  WHERE c.family_id=presented.family_id AND c.last_local_token_id=head.id AND c.user_id=binding.principal_id
   AND c.provider_id=binding.provider_id AND c.subject=binding.uoa_subject
   AND c.organization_id=binding.external_org_id AND c.team_id=binding.external_team_id
   AND c.token_version=binding.uoa_token_version AND c.refresh_token_expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 IF binding.uoa_subject IS NULL THEN
  SELECT m.role::text INTO organization_role FROM public.organization_members m
   WHERE m.organization_id=binding.organization_id AND m.user_id=binding.principal_id AND m.deactivated_at IS NULL;
  SELECT m.role::text INTO team_role FROM public.team_members m WHERE m.team_id=binding.team_id AND m.user_id=binding.principal_id;
  IF organization_role IS NULL OR team_role IS NULL THEN RETURN NULL; END IF;
 END IF;
 RETURN jsonb_build_object('organizationId',binding.organization_id,'teamId',binding.team_id,
  'principalKind','user','principalId',binding.principal_id,'subjectVersion',binding.subject_version::text,
  'authorityKind','human_session','authorityRef',binding.session_id,'authorityFence',binding.scope_generation::text,
  'evidenceDigest',binding.token_hash,'externalOrganizationId',binding.external_org_id,'externalTeamId',binding.external_team_id,
  'uoaSubject',binding.uoa_subject,'uoaTokenVersion',binding.uoa_token_version,
  'localOrganizationRole',organization_role,'localTeamRole',team_role,'sourceMode','interactive',
  'expiresAt',LEAST((control->>'expiresAt')::bigint,floor(extract(epoch FROM binding.expires_at)*1000)::bigint,
   COALESCE(floor(extract(epoch FROM lease.expires_at)*1000)::bigint,(control->>'expiresAt')::bigint)));
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $source$;
ALTER FUNCTION security.original_refresh_cookie_source(text,uuid,text,boolean) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_refresh_cookie_source(text,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_refresh_cookie_source(text,uuid,text,boolean) TO nessie_auth_broker_owner;

-- Preserve the independent agent/voice inspector when it has been installed.
DO $inspector$
BEGIN
 IF to_regprocedure('security.auth_inspect_credential(jsonb)') IS NOT NULL THEN
  ALTER FUNCTION security.auth_inspect_credential(jsonb) RENAME TO auth_inspect_original_scoped_credential;
  REVOKE EXECUTE ON FUNCTION security.auth_inspect_original_scoped_credential(jsonb) FROM nessie_auth_control;
  UPDATE security.protected_catalogue SET object_name='auth_inspect_original_scoped_credential'
   WHERE schema_name='security' AND object_kind='function' AND object_name='auth_inspect_credential' AND signature='3802';
 END IF;
END $inspector$;
CREATE FUNCTION security.auth_inspect_credential(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE control jsonb;source jsonb;binding security.refresh_cookie_bindings;presented record;
BEGIN
 IF input->>'purpose' IS DISTINCT FROM 'admit_refresh_cookie' THEN
  IF to_regprocedure('security.auth_inspect_original_scoped_credential(jsonb)') IS NULL THEN
   RAISE EXCEPTION 'Original credential inspector unavailable' USING ERRCODE='42501'; END IF;
  RETURN security.auth_inspect_original_scoped_credential(input);
 END IF;
 control:=security.require_control(input,'auth_inspect_credential','nessie_auth_control');
 IF input-'_controlAssertion'-ARRAY['purpose','tokenHash','receiptId','receiptFence']<>'{}'::jsonb
  OR control->>'kind' IS DISTINCT FROM 'credential_bearer' OR control->>'issuerId' IS DISTINCT FROM 'nessie.refresh.bearer.v1'
  OR input->>'tokenHash' IS DISTINCT FROM control->>'evidenceDigest'
  OR input->>'tokenHash' !~ '^[0-9a-f]{64}$'
  OR (input ? 'receiptId')<>(input ? 'receiptFence') THEN
  RAISE EXCEPTION 'Original cookie admission refused' USING ERRCODE='42501'; END IF;
 source:=security.original_refresh_cookie_source(input->>'tokenHash',(input->>'receiptId')::uuid,input->>'receiptFence');
 IF source IS NOT NULL OR input ? 'receiptId' THEN RETURN source; END IF;
 -- Reuse after grace retires this proved family only. A retired Team selection
 -- fails the original source check and cannot revoke the new selection's family.
 source:=security.original_refresh_cookie_source(input->>'tokenHash',NULL,NULL,true);
 IF source IS NULL THEN RETURN NULL; END IF;
 SELECT b.* INTO binding FROM security.refresh_cookie_bindings b WHERE b.token_hash=input->>'tokenHash';
 SELECT r.family_id,r.revoked_at,r.replaced_by_id,r.replay_protected_until INTO presented FROM public.refresh_tokens r
  WHERE r.id=binding.token_id;
 IF presented.revoked_at IS NOT NULL AND presented.replaced_by_id IS NOT NULL
  AND (presented.replay_protected_until IS NULL OR presented.replay_protected_until<=clock_timestamp()) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||presented.family_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||presented.family_id::text,0));
  IF security.original_refresh_cookie_source(input->>'tokenHash',NULL,NULL,true) IS NULL THEN RETURN NULL; END IF;
  UPDATE public.refresh_tokens SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE family_id=presented.family_id;
  UPDATE public.auth_sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp())
   WHERE id=binding.session_id AND user_id=binding.principal_id AND scope_generation=binding.scope_generation;
 END IF;
 RETURN NULL;
END $inspect$;
ALTER FUNCTION security.auth_inspect_credential(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_inspect_credential(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_inspect_credential(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_rotate_refresh_family(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $rotate$
DECLARE control jsonb:=security.require_control(input,'auth_rotate_refresh_family','nessie_auth_control');
 source jsonb;original jsonb;binding security.refresh_cookie_bindings;lease security.refresh_cookie_use_receipts;
 new_token_id uuid:=gen_random_uuid();selected_family_id uuid:=gen_random_uuid();fence text:=encode(public.gen_random_bytes(32),'hex');
 predecessor record;successor record;head record;depth integer:=1;expiry timestamptz;encrypted jsonb;replayed boolean:=false;
BEGIN
 IF control->>'kind' IS DISTINCT FROM 'interactive_session' THEN
  RAISE EXCEPTION 'Original cookie session required' USING ERRCODE='42501'; END IF;
 original:=security.inspect_current_session();
 source:=security.session_source_metadata(original);
 IF original IS NULL OR source IS NULL THEN RAISE EXCEPTION 'Original cookie session retired' USING ERRCODE='42501'; END IF;
 IF input->>'purpose'='issue_cookie' THEN
  IF input-'_controlAssertion'-ARRAY['purpose','tokenHash','expiresAt','userAgent','clientType','uoaEncrypted']<>'{}'::jsonb
   OR jsonb_typeof(input->'tokenHash') IS DISTINCT FROM 'string' OR input->>'tokenHash' !~ '^[0-9a-f]{64}$'
   OR jsonb_typeof(input->'expiresAt') IS DISTINCT FROM 'string'
   OR jsonb_typeof(input->'userAgent') IS DISTINCT FROM 'string' OR length(input->>'userAgent')>512
   OR (input->>'clientType' IS NOT NULL AND input->>'clientType' NOT IN ('native-desktop','native-ios','native-android','native-mobile')) THEN
   RAISE EXCEPTION 'Cookie issue input refused' USING ERRCODE='42501'; END IF;
  expiry:=LEAST((input->>'expiresAt')::timestamptz,(source->>'expires_at')::timestamptz,
   clock_timestamp()+interval '90 days');
  IF source->>'uoa_subject' IS NOT NULL THEN
   encrypted:=input->'uoaEncrypted';
   IF jsonb_typeof(encrypted) IS DISTINCT FROM 'object'
    OR encrypted-ARRAY['hash','ciphertext','iv','authTag','expiresAt','configUrl']<>'{}'::jsonb
    OR encrypted->>'hash' !~ '^[0-9a-f]{64}$'
    OR EXISTS(SELECT 1 FROM jsonb_each(encrypted) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
    OR length(encrypted->>'ciphertext') NOT BETWEEN 1 AND 131072 OR length(encrypted->>'iv') NOT BETWEEN 1 AND 512
    OR length(encrypted->>'authTag') NOT BETWEEN 1 AND 512 OR length(encrypted->>'configUrl') NOT BETWEEN 1 AND 2048
    OR encrypted->>'configUrl' NOT LIKE 'https://%' OR (SELECT count(*) FROM jsonb_object_keys(encrypted))<>6 THEN
    RAISE EXCEPTION 'Cookie encrypted family refused' USING ERRCODE='42501'; END IF;
   expiry:=LEAST(expiry,(encrypted->>'expiresAt')::timestamptz);
  ELSIF input ? 'uoaEncrypted' THEN RAISE EXCEPTION 'Local cookie cannot carry an upstream family' USING ERRCODE='42501'; END IF;
  IF expiry<=clock_timestamp() THEN RAISE EXCEPTION 'Cookie expiry refused' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||selected_family_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||selected_family_id::text,0));
  PERFORM 1 FROM public.auth_sessions s WHERE s.id=(source->>'session_id')::uuid
   AND s.user_id=(source->>'principal_id')::uuid AND s.scope_generation=(source->>'scope_generation')::bigint
   AND s.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND OR security.inspect_current_session() IS NULL OR security.session_source_metadata(original) IS NULL
   OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
   RAISE EXCEPTION 'Original cookie issuer retired under lock' USING ERRCODE='42501'; END IF;
  INSERT INTO public.refresh_tokens(id,user_id,family_id,session_id,provider_id,provider_type,token_hash,expires_at,user_agent,client_type)
   VALUES(new_token_id,(source->>'principal_id')::uuid,selected_family_id,(source->>'session_id')::uuid,source->>'provider_id',
    CASE WHEN source->>'uoa_subject' IS NULL THEN 'local-bootstrap' ELSE 'uoa' END,input->>'tokenHash',expiry,NULLIF(input->>'userAgent',''),input->>'clientType');
  INSERT INTO security.refresh_cookie_bindings(token_id,token_hash,session_id,scope_generation,principal_id,subject_version,
   organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,provider_id,provider_type,expires_at)
   VALUES(new_token_id,input->>'tokenHash',(source->>'session_id')::uuid,(source->>'scope_generation')::bigint,
    (source->>'principal_id')::uuid,(source->>'subject_version')::bigint,(source->>'organization_id')::uuid,
    (source->>'team_id')::uuid,source->>'external_org_id',source->>'external_team_id',source->>'uoa_subject',
    (source->>'uoa_token_version')::bigint,source->>'provider_id',CASE WHEN source->>'uoa_subject' IS NULL THEN 'local-bootstrap' ELSE 'uoa' END,expiry);
  IF encrypted IS NOT NULL THEN
   INSERT INTO public.uoa_session_credentials(family_id,user_id,provider_id,subject,organization_id,team_id,token_version,
    config_url,refresh_token_hash,refresh_token_ciphertext,refresh_token_iv,refresh_token_auth_tag,refresh_token_expires_at,last_local_token_id,updated_at)
    VALUES(selected_family_id,(source->>'principal_id')::uuid,source->>'provider_id',source->>'uoa_subject',source->>'external_org_id',
     source->>'external_team_id',(source->>'uoa_token_version')::bigint,encrypted->>'configUrl',encrypted->>'hash',
     encrypted->>'ciphertext',encrypted->>'iv',encrypted->>'authTag',(encrypted->>'expiresAt')::timestamptz,new_token_id,clock_timestamp());
  END IF;
  IF security.inspect_current_session() IS NULL OR security.session_source_metadata(original) IS NULL
   OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
   RAISE EXCEPTION 'Original cookie issuer retired before return' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
 END IF;
 IF input->>'purpose'='prepare_cookie_rotation' THEN
  IF input-'_controlAssertion'-ARRAY['purpose','tokenHash']<>'{}'::jsonb
   OR input->>'tokenHash' IS DISTINCT FROM control->>'evidenceDigest' THEN
   RAISE EXCEPTION 'Original cookie preparation refused' USING ERRCODE='42501'; END IF;
  original:=security.original_refresh_cookie_source(input->>'tokenHash');
  IF original IS NULL OR original->>'authorityRef' IS DISTINCT FROM control->>'authorityRef'
   OR original->>'authorityFence' IS DISTINCT FROM control->>'authorityFence'
   OR original->>'principalId' IS DISTINCT FROM control->>'principalId'
   OR original->>'organizationId' IS DISTINCT FROM control->>'organizationId'
   OR original->>'teamId' IS DISTINCT FROM control->>'teamId' THEN
   RAISE EXCEPTION 'Original cookie preparation refused' USING ERRCODE='42501'; END IF;
  SELECT b.* INTO binding FROM security.refresh_cookie_bindings b WHERE b.token_hash=input->>'tokenHash';
  SELECT r.family_id INTO selected_family_id FROM public.refresh_tokens r WHERE r.id=binding.token_id;
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||selected_family_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||selected_family_id::text,0));
  PERFORM 1 FROM public.auth_sessions s WHERE s.id=binding.session_id AND s.user_id=binding.principal_id
   AND s.scope_generation=binding.scope_generation AND s.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND OR security.original_refresh_cookie_source(binding.token_hash) IS NULL THEN
   RAISE EXCEPTION 'Original cookie preparation retired under lock' USING ERRCODE='42501'; END IF;
  expiry:=LEAST(binding.expires_at,clock_timestamp()+interval '20 seconds');
  INSERT INTO security.refresh_cookie_use_receipts(fence,token_id,family_id,token_hash,expires_at)
   VALUES(fence,binding.token_id,selected_family_id,binding.token_hash,expiry) RETURNING * INTO lease;
  IF security.original_refresh_cookie_source(lease.token_hash,lease.id,lease.fence) IS NULL THEN
   RAISE EXCEPTION 'Original cookie preparation retired before return' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('receiptId',lease.id,'receiptFence',lease.fence,
   'expiresAt',floor(extract(epoch FROM lease.expires_at)*1000)::bigint);
 END IF;
 IF input->>'purpose' IS DISTINCT FROM 'consume_cookie_rotation'
  OR input-'_controlAssertion'-ARRAY['purpose','receiptId','receiptFence','successorHash']<>'{}'::jsonb
  OR jsonb_typeof(input->'successorHash') IS DISTINCT FROM 'string' OR input->>'successorHash' !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Original cookie rotation refused' USING ERRCODE='42501'; END IF;
 SELECT r.* INTO lease FROM security.refresh_cookie_use_receipts r WHERE r.id=(input->>'receiptId')::uuid
  AND r.fence=input->>'receiptFence' AND r.token_hash=control->>'evidenceDigest' AND r.expires_at>clock_timestamp();
 IF lease.id IS NULL THEN RAISE EXCEPTION 'Original cookie lease refused' USING ERRCODE='42501'; END IF;
 original:=security.original_refresh_cookie_source(lease.token_hash,lease.id,lease.fence);
 IF original IS NULL OR original->>'authorityRef' IS DISTINCT FROM control->>'authorityRef'
  OR original->>'authorityFence' IS DISTINCT FROM control->>'authorityFence'
  OR original->>'principalId' IS DISTINCT FROM control->>'principalId'
  OR original->>'organizationId' IS DISTINCT FROM control->>'organizationId'
  OR original->>'teamId' IS DISTINCT FROM control->>'teamId' THEN
  RAISE EXCEPTION 'Original cookie rotation retired' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||lease.family_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||lease.family_id::text,0));
 SELECT r.* INTO lease FROM security.refresh_cookie_use_receipts r WHERE r.id=(input->>'receiptId')::uuid
  AND r.fence=input->>'receiptFence' AND r.token_hash=control->>'evidenceDigest'
  AND r.expires_at>clock_timestamp() FOR UPDATE;
 IF lease.id IS NULL THEN RAISE EXCEPTION 'Original cookie lease retired under lock' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.auth_sessions s WHERE s.id=(control->>'authorityRef')::uuid
  AND s.user_id=(control->>'principalId')::uuid AND s.scope_generation=(control->>'authorityFence')::bigint
  AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original cookie session retired under lock' USING ERRCODE='42501'; END IF;
 IF security.original_refresh_cookie_source(lease.token_hash,lease.id,lease.fence) IS NULL THEN
  RAISE EXCEPTION 'Original cookie source retired under lock' USING ERRCODE='42501'; END IF;
 SELECT r.id,r.user_id,r.session_id,r.provider_id,r.provider_type,r.expires_at,r.revoked_at,r.replaced_by_id,
  r.user_agent,r.client_type INTO predecessor FROM public.refresh_tokens r WHERE r.id=lease.token_id FOR UPDATE;
 IF predecessor.revoked_at IS NOT NULL THEN
  SELECT r.id,r.token_hash,r.expires_at,r.revoked_at,r.replaced_by_id INTO successor
   FROM public.refresh_tokens r WHERE r.id=predecessor.replaced_by_id;
  IF successor.id IS NULL OR successor.token_hash IS DISTINCT FROM input->>'successorHash' THEN
   RAISE EXCEPTION 'Deterministic cookie replay refused' USING ERRCODE='42501'; END IF;
  new_token_id:=successor.id;head:=successor;replayed:=true;
  LOOP
   EXIT WHEN head.revoked_at IS NULL;
   IF head.replaced_by_id IS NULL OR depth>=32 THEN
    RAISE EXCEPTION 'Original cookie replay chain refused' USING ERRCODE='42501'; END IF;
   SELECT r.id,r.token_hash,r.expires_at,r.revoked_at,r.replaced_by_id INTO head
    FROM public.refresh_tokens r WHERE r.id=head.replaced_by_id AND r.family_id=lease.family_id;
   IF head.id IS NULL THEN RAISE EXCEPTION 'Original cookie replay head unavailable' USING ERRCODE='42501'; END IF;
   depth:=depth+1;
  END LOOP;
  expiry:=head.expires_at;
 ELSE
  expiry:=predecessor.expires_at;
  INSERT INTO public.refresh_tokens(id,user_id,family_id,session_id,provider_id,provider_type,token_hash,expires_at,user_agent,client_type)
   VALUES(new_token_id,predecessor.user_id,lease.family_id,predecessor.session_id,predecessor.provider_id,
    predecessor.provider_type,input->>'successorHash',expiry,predecessor.user_agent,predecessor.client_type);
  SELECT b.* INTO binding FROM security.refresh_cookie_bindings b WHERE b.token_id=lease.token_id;
  INSERT INTO security.refresh_cookie_bindings SELECT new_token_id,input->>'successorHash',b.session_id,b.scope_generation,
   b.principal_id,b.subject_version,b.organization_id,b.team_id,b.external_org_id,b.external_team_id,b.uoa_subject,
   b.uoa_token_version,b.provider_id,b.provider_type,b.expires_at,clock_timestamp()
   FROM security.refresh_cookie_bindings b WHERE b.token_id=lease.token_id;
  UPDATE public.refresh_tokens SET revoked_at=clock_timestamp(),replaced_by_id=new_token_id,
   replay_protected_until=clock_timestamp()+interval '60 seconds' WHERE id=lease.token_id AND revoked_at IS NULL;
  IF predecessor.provider_type='uoa' THEN
   UPDATE public.uoa_session_credentials SET last_local_token_id=new_token_id,updated_at=clock_timestamp()
    WHERE family_id=lease.family_id AND last_local_token_id=lease.token_id AND user_id=predecessor.user_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Original encrypted family changed' USING ERRCODE='42501'; END IF;
  END IF;
 END IF;
 IF lease.consumed_at IS NOT NULL AND lease.successor_token_id IS DISTINCT FROM new_token_id THEN
  RAISE EXCEPTION 'Original cookie lease replay refused' USING ERRCODE='42501'; END IF;
 UPDATE security.refresh_cookie_use_receipts SET consumed_at=COALESCE(consumed_at,clock_timestamp()),successor_token_id=new_token_id
  WHERE id=lease.id;
 IF security.original_refresh_cookie_source(lease.token_hash,lease.id,lease.fence) IS NULL THEN
  RAISE EXCEPTION 'Original cookie rotation retired before return' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint,
  'replayed',replayed,'successorDepth',depth);
END $rotate$;
ALTER FUNCTION security.auth_rotate_refresh_family(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_rotate_refresh_family(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_rotate_refresh_family(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('original_refresh_cookie_source','auth_inspect_credential',
   'auth_inspect_original_scoped_credential','auth_rotate_refresh_family')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
  SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['refresh_cookie_bindings','refresh_cookie_use_receipts']);
SELECT security.record_table_contracts('public',ARRAY['refresh_tokens','uoa_session_credentials','auth_sessions',
 'organization_members','team_members']);
