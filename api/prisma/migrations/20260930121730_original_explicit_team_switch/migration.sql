-- A Team change is an explicit original-source handoff, never a refresh drift.
CREATE TABLE security.team_switch_use_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fence text NOT NULL CHECK(fence~'^[0-9a-f]{64}$'),
 token_id uuid NOT NULL REFERENCES security.refresh_cookie_bindings(token_id) ON DELETE CASCADE,
 token_hash text NOT NULL CHECK(token_hash~'^[0-9a-f]{64}$'),family_id uuid NOT NULL,
 original_session_id uuid NOT NULL,original_scope_generation bigint NOT NULL CHECK(original_scope_generation>=0),
 principal_id uuid NOT NULL,subject_version bigint NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 external_org_id text NOT NULL,external_team_id text NOT NULL,uoa_subject text NOT NULL,uoa_token_version bigint NOT NULL,
 provider_id text NOT NULL,family_generation integer NOT NULL,predecessor_hash text NOT NULL,
 family_head_id uuid NOT NULL,target_external_org_id text NOT NULL,target_external_team_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,consumed_at timestamptz,
 binding_intent_id uuid REFERENCES security.uoa_binding_intents(id) ON DELETE CASCADE,
 successor_token_id uuid REFERENCES security.refresh_cookie_bindings(token_id) ON DELETE CASCADE,
 FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id),
 CHECK(expires_at>created_at AND predecessor_hash~'^[0-9a-f]{64}$'),
 CHECK((consumed_at IS NULL)=(successor_token_id IS NULL))
);
ALTER TABLE security.team_switch_use_intents OWNER TO nessie_data_owner;
ALTER TABLE security.team_switch_use_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.team_switch_use_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.team_switch_use_intents FROM PUBLIC;
GRANT SELECT,INSERT ON security.team_switch_use_intents TO nessie_auth_broker_owner;
GRANT UPDATE(binding_intent_id,consumed_at,successor_token_id) ON security.team_switch_use_intents TO nessie_auth_broker_owner;
GRANT SELECT ON security.team_switch_use_intents TO nessie_scope_verifier;
CREATE POLICY fixed_original_switch ON security.team_switch_use_intents TO nessie_auth_broker_owner
 USING(true) WITH CHECK(true);
CREATE POLICY private_original_switch ON security.team_switch_use_intents FOR SELECT TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','team_switch_use_intents','table','PRIVATE_AUTHORITY');

CREATE POLICY original_switch_cookie_metadata ON public.refresh_tokens FOR SELECT TO nessie_scope_verifier
 USING(security.current_control()->>'operation' IN ('auth_begin_team_switch','auth_consume_team_switch'));
CREATE POLICY original_switch_family_metadata ON public.uoa_session_credentials FOR SELECT TO nessie_scope_verifier
 USING(security.current_control()->>'operation' IN ('auth_begin_team_switch','auth_consume_team_switch'));
CREATE POLICY fixed_switch_cookie_read ON public.refresh_tokens FOR SELECT TO nessie_auth_broker_owner
 USING((security.current_control()->>'operation'='auth_begin_team_switch'
  AND user_id::text=security.current_control()->>'principalId' AND session_id::text=security.current_control()->>'authorityRef')
 OR (security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i WHERE i.binding_intent_id::text=security.current_control()->>'authorityRef'
   AND i.principal_id=refresh_tokens.user_id AND i.original_session_id=refresh_tokens.session_id
   AND i.family_id=refresh_tokens.family_id AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp())));
CREATE POLICY fixed_switch_family_read ON public.uoa_session_credentials FOR SELECT TO nessie_auth_broker_owner
 USING((security.current_control()->>'operation'='auth_begin_team_switch'
  AND user_id::text=security.current_control()->>'principalId')
 OR (security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i WHERE i.binding_intent_id::text=security.current_control()->>'authorityRef'
   AND i.principal_id=uoa_session_credentials.user_id AND i.family_id=uoa_session_credentials.family_id
   AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp())));
CREATE POLICY fixed_switch_source_lock ON public.auth_sessions FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_begin_team_switch'
  AND security.current_control()->>'kind'='interactive_session'
  AND id::text=security.current_control()->>'authorityRef' AND user_id::text=security.current_control()->>'principalId'
  AND scope_generation::text=security.current_control()->>'authorityFence' AND revoked_at IS NULL)
 WITH CHECK(security.current_control()->>'operation'='auth_begin_team_switch'
  AND id::text=security.current_control()->>'authorityRef' AND user_id::text=security.current_control()->>'principalId'
  AND scope_generation::text=security.current_control()->>'authorityFence' AND revoked_at IS NULL);
CREATE POLICY fixed_switch_original_session_read ON public.auth_sessions FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i WHERE i.binding_intent_id::text=security.current_control()->>'authorityRef'
   AND i.original_session_id=auth_sessions.id AND i.principal_id=auth_sessions.user_id
   AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()));
GRANT UPDATE(selected_organization_id,selected_team_id,scope_generation) ON public.auth_sessions TO nessie_auth_broker_owner;
CREATE POLICY fixed_switch_original_session_write ON public.auth_sessions FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_consume_team_switch'
  AND security.current_control()->>'kind'='verified_uoa_binding' AND revoked_at IS NULL AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i WHERE i.binding_intent_id::text=security.current_control()->>'authorityRef'
   AND i.original_session_id=auth_sessions.id AND i.principal_id=auth_sessions.user_id
   AND i.original_scope_generation=auth_sessions.scope_generation
   AND i.organization_id=auth_sessions.selected_organization_id AND i.team_id=auth_sessions.selected_team_id
   AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()))
 WITH CHECK(security.current_control()->>'operation'='auth_consume_team_switch'
  AND security.current_control()->>'kind'='verified_uoa_binding' AND revoked_at IS NULL AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i JOIN security.uoa_binding_intents b ON b.id=i.binding_intent_id
   WHERE b.id::text=security.current_control()->>'authorityRef' AND b.fence=security.current_control()->>'authorityFence'
   AND i.original_session_id=auth_sessions.id AND i.principal_id=auth_sessions.user_id
   AND i.original_scope_generation+1=auth_sessions.scope_generation
   AND b.organization_id=auth_sessions.selected_organization_id AND b.team_id=auth_sessions.selected_team_id
   AND b.principal_id=i.principal_id AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()));
CREATE POLICY fixed_switch_retire_original_family ON public.refresh_tokens FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i WHERE i.binding_intent_id::text=security.current_control()->>'authorityRef'
   AND i.principal_id=refresh_tokens.user_id AND i.original_session_id=refresh_tokens.session_id
   AND i.family_id=refresh_tokens.family_id AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()))
 WITH CHECK(security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i WHERE i.binding_intent_id::text=security.current_control()->>'authorityRef'
   AND i.principal_id=refresh_tokens.user_id AND i.original_session_id=refresh_tokens.session_id
   AND i.family_id=refresh_tokens.family_id AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()));
CREATE POLICY fixed_switch_target_cookie ON public.refresh_tokens FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i JOIN security.uoa_binding_intents b ON b.id=i.binding_intent_id
   WHERE b.id::text=security.current_control()->>'authorityRef' AND b.fence=security.current_control()->>'authorityFence'
   AND i.principal_id=refresh_tokens.user_id AND i.original_session_id=refresh_tokens.session_id
   AND b.principal_id=i.principal_id AND b.provider_id=refresh_tokens.provider_id
   AND refresh_tokens.provider_type='uoa' AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()));
CREATE POLICY fixed_switch_target_family ON public.uoa_session_credentials FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.current_control()->>'operation'='auth_consume_team_switch' AND EXISTS(
  SELECT 1 FROM security.team_switch_use_intents i JOIN security.uoa_binding_intents b ON b.id=i.binding_intent_id
   WHERE b.id::text=security.current_control()->>'authorityRef' AND b.fence=security.current_control()->>'authorityFence'
   AND i.principal_id=uoa_session_credentials.user_id AND b.principal_id=i.principal_id
   AND b.provider_id=uoa_session_credentials.provider_id AND b.uoa_subject=uoa_session_credentials.subject
   AND b.external_org_id=uoa_session_credentials.organization_id AND b.external_team_id=uoa_session_credentials.team_id
   AND b.uoa_token_version=uoa_session_credentials.token_version AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()));

CREATE FUNCTION security.original_team_switch_source(intent security.team_switch_use_intents) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE original jsonb;control jsonb:=security.current_control();
BEGIN
 IF control IS NULL OR intent.id IS NULL OR intent.expires_at<=clock_timestamp() OR intent.consumed_at IS NOT NULL
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN false; END IF;
 original:=security.original_refresh_cookie_source(intent.token_hash);
 RETURN original IS NOT NULL AND original->>'authorityRef'=intent.original_session_id::text
  AND original->>'authorityFence'=intent.original_scope_generation::text
  AND original->>'principalId'=intent.principal_id::text AND original->>'subjectVersion'=intent.subject_version::text
  AND original->>'organizationId'=intent.organization_id::text AND original->>'teamId'=intent.team_id::text
  AND original->>'externalOrganizationId'=intent.external_org_id AND original->>'externalTeamId'=intent.external_team_id
  AND original->>'uoaSubject'=intent.uoa_subject AND original->>'uoaTokenVersion'=intent.uoa_token_version::text
  AND EXISTS(SELECT 1 FROM public.uoa_session_credentials c WHERE c.family_id=intent.family_id
   AND c.user_id=intent.principal_id AND c.provider_id=intent.provider_id AND c.subject=intent.uoa_subject
   AND c.organization_id=intent.external_org_id AND c.team_id=intent.external_team_id
   AND c.token_version=intent.uoa_token_version AND c.last_local_token_id=intent.family_head_id
   AND c.refresh_token_hash=intent.predecessor_hash AND c.generation=intent.family_generation
   AND c.refresh_token_expires_at>clock_timestamp());
EXCEPTION WHEN data_exception THEN RETURN false;
END $source$;
ALTER FUNCTION security.original_team_switch_source(security.team_switch_use_intents) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.original_team_switch_source(security.team_switch_use_intents) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_team_switch_source(security.team_switch_use_intents) TO nessie_auth_broker_owner;
GRANT SELECT(refresh_token_hash,generation) ON public.uoa_session_credentials TO nessie_scope_verifier;

CREATE FUNCTION security.auth_begin_team_switch(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $begin$
DECLARE control jsonb:=security.require_control(input,'auth_begin_team_switch','nessie_auth_control');
 original jsonb;binding security.refresh_cookie_bindings;family record;intent security.team_switch_use_intents;
 target jsonb:=input->'target';fence text:=encode(public.gen_random_bytes(32),'hex');expiry timestamptz;
BEGIN
 IF input-'_controlAssertion'-ARRAY['tokenHash','target']<>'{}'::jsonb
  OR jsonb_typeof(input->'tokenHash') IS DISTINCT FROM 'string' OR input->>'tokenHash' !~ '^[0-9a-f]{64}$'
  OR jsonb_typeof(target) IS DISTINCT FROM 'object' OR target-ARRAY['organizationId','teamId']<>'{}'::jsonb
  OR jsonb_typeof(target->'organizationId') IS DISTINCT FROM 'string' OR length(target->>'organizationId') NOT BETWEEN 1 AND 200
  OR jsonb_typeof(target->'teamId') IS DISTINCT FROM 'string' OR length(target->>'teamId') NOT BETWEEN 1 AND 200
  OR control->>'kind' IS DISTINCT FROM 'interactive_session' OR control->>'uoaSubject' IS NULL
  OR control->>'issuerId' IS DISTINCT FROM 'nessie.session.v1' THEN
  RAISE EXCEPTION 'Original Team switch refused' USING ERRCODE='42501'; END IF;
 original:=security.original_refresh_cookie_source(input->>'tokenHash');
 IF original IS NULL OR original->>'authorityRef' IS DISTINCT FROM control->>'authorityRef'
  OR original->>'authorityFence' IS DISTINCT FROM control->>'authorityFence'
  OR original->>'principalId' IS DISTINCT FROM control->>'principalId'
  OR original->>'subjectVersion' IS DISTINCT FROM control->>'subjectVersion'
  OR original->>'organizationId' IS DISTINCT FROM control->>'organizationId'
  OR original->>'teamId' IS DISTINCT FROM control->>'teamId'
  OR original->>'uoaSubject' IS DISTINCT FROM control->>'uoaSubject'
  OR original->>'uoaTokenVersion' IS DISTINCT FROM control->>'uoaTokenVersion' THEN
  RAISE EXCEPTION 'Original Team switch refused' USING ERRCODE='42501'; END IF;
 SELECT b.* INTO binding FROM security.refresh_cookie_bindings b WHERE b.token_hash=input->>'tokenHash';
 SELECT c.family_id,c.user_id,c.provider_id,c.subject,c.organization_id,c.team_id,c.token_version,c.config_url,
  c.refresh_token_hash,c.refresh_token_ciphertext,c.refresh_token_iv,c.refresh_token_auth_tag,c.refresh_token_expires_at,
  c.last_local_token_id,c.generation INTO family FROM public.uoa_session_credentials c JOIN public.refresh_tokens r
  ON r.family_id=c.family_id AND r.id=binding.token_id WHERE c.user_id=binding.principal_id AND c.provider_id=binding.provider_id;
 IF family.family_id IS NULL THEN RAISE EXCEPTION 'Original Team switch refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||family.family_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||family.family_id::text,0));
 PERFORM 1 FROM public.auth_sessions s WHERE s.id=binding.session_id AND s.user_id=binding.principal_id
  AND s.scope_generation=binding.scope_generation AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND OR security.original_refresh_cookie_source(binding.token_hash) IS NULL
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
  RAISE EXCEPTION 'Original Team switch retired under lock' USING ERRCODE='42501'; END IF;
 SELECT c.family_id,c.user_id,c.provider_id,c.subject,c.organization_id,c.team_id,c.token_version,c.config_url,
  c.refresh_token_hash,c.refresh_token_ciphertext,c.refresh_token_iv,c.refresh_token_auth_tag,c.refresh_token_expires_at,
  c.last_local_token_id,c.generation INTO family FROM public.uoa_session_credentials c WHERE c.family_id=family.family_id;
 IF family.family_id IS NULL OR EXISTS(SELECT 1 FROM security.team_switch_use_intents i
  WHERE i.family_id=family.family_id AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp())
  OR EXISTS(SELECT 1 FROM security.uoa_family_use_receipts r WHERE r.family_id=family.family_id
   AND r.consumed_at IS NULL AND r.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Original Team switch is busy' USING ERRCODE='40001'; END IF;
 expiry:=LEAST(clock_timestamp()+interval '20 seconds',binding.expires_at,family.refresh_token_expires_at,
  to_timestamp((control->>'expiresAt')::numeric/1000));
 INSERT INTO security.team_switch_use_intents(fence,token_id,token_hash,family_id,original_session_id,
  original_scope_generation,principal_id,subject_version,organization_id,team_id,external_org_id,external_team_id,
  uoa_subject,uoa_token_version,provider_id,family_generation,predecessor_hash,family_head_id,
  target_external_org_id,target_external_team_id,expires_at)
 VALUES(fence,binding.token_id,binding.token_hash,family.family_id,binding.session_id,binding.scope_generation,
  binding.principal_id,binding.subject_version,binding.organization_id,binding.team_id,binding.external_org_id,
  binding.external_team_id,binding.uoa_subject,binding.uoa_token_version,binding.provider_id,family.generation,
  family.refresh_token_hash,family.last_local_token_id,target->>'organizationId',target->>'teamId',expiry) RETURNING * INTO intent;
 IF NOT security.original_team_switch_source(intent) THEN
  RAISE EXCEPTION 'Original Team switch retired before return' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('intentId',intent.id,'intentFence',intent.fence,
  'expiresAt',floor(extract(epoch FROM intent.expires_at)*1000)::bigint,'providerId',intent.provider_id,
  'configUrl',family.config_url,'predecessorHash',intent.predecessor_hash,
  'identity',jsonb_build_object('subject',intent.uoa_subject,'organizationId',intent.external_org_id,
   'teamId',intent.external_team_id,'tokenVersion',intent.uoa_token_version),
  'encrypted',jsonb_build_object('ciphertext',family.refresh_token_ciphertext,
   'iv',family.refresh_token_iv,'authTag',family.refresh_token_auth_tag));
END $begin$;
ALTER FUNCTION security.auth_begin_team_switch(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_team_switch(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_team_switch(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_consume_team_switch(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $consume$
DECLARE control jsonb:=security.require_control(input,'auth_consume_team_switch','nessie_auth_control');
 intent security.team_switch_use_intents;target security.uoa_binding_intents;old_token record;encrypted jsonb:=input->'uoaEncrypted';
 new_token_id uuid:=gen_random_uuid();new_family_id uuid:=gen_random_uuid();expiry timestamptz;next_generation bigint;source jsonb;
BEGIN
 IF input-'_controlAssertion'-ARRAY['switchIntentId','switchIntentFence','bindingIntentId','bindingIntentFence',
  'successorHash','expiresAt','uoaEncrypted']<>'{}'::jsonb OR control->>'kind' IS DISTINCT FROM 'verified_uoa_binding'
  OR control->>'issuerId' IS DISTINCT FROM 'nessie.uoa.exchange.v1'
  OR input->>'bindingIntentId' IS DISTINCT FROM control->>'authorityRef'
  OR input->>'bindingIntentFence' IS DISTINCT FROM control->>'authorityFence'
  OR jsonb_typeof(input->'successorHash') IS DISTINCT FROM 'string' OR input->>'successorHash' !~ '^[0-9a-f]{64}$'
  OR jsonb_typeof(input->'expiresAt') IS DISTINCT FROM 'string' OR jsonb_typeof(encrypted) IS DISTINCT FROM 'object'
  OR encrypted-ARRAY['hash','ciphertext','iv','authTag','expiresAt','configUrl']<>'{}'::jsonb
  OR (SELECT count(*) FROM jsonb_object_keys(encrypted))<>6
  OR EXISTS(SELECT 1 FROM jsonb_each(encrypted) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
  OR encrypted->>'hash' !~ '^[0-9a-f]{64}$' OR encrypted->>'configUrl' NOT LIKE 'https://%'
  OR length(encrypted->>'ciphertext') NOT BETWEEN 1 AND 131072 OR length(encrypted->>'iv') NOT BETWEEN 1 AND 512
  OR length(encrypted->>'authTag') NOT BETWEEN 1 AND 512 OR length(encrypted->>'configUrl') NOT BETWEEN 1 AND 2048 THEN
  RAISE EXCEPTION 'Original Team switch completion refused' USING ERRCODE='42501'; END IF;
 SELECT i.* INTO intent FROM security.team_switch_use_intents i WHERE i.id=(input->>'switchIntentId')::uuid
  AND i.fence=input->>'switchIntentFence' AND i.consumed_at IS NULL;
 IF intent.id IS NULL OR intent.target_external_org_id IS DISTINCT FROM control->>'externalOrganizationId'
  OR intent.target_external_team_id IS DISTINCT FROM control->>'externalTeamId'
  OR intent.uoa_subject IS DISTINCT FROM control->>'uoaSubject'
  OR (control->>'uoaTokenVersion')::bigint<intent.uoa_token_version THEN
  RAISE EXCEPTION 'Original Team switch completion refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||intent.family_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:refresh-family:'||intent.family_id::text,0));
 SELECT i.* INTO intent FROM security.team_switch_use_intents i WHERE i.id=intent.id
  AND i.fence=input->>'switchIntentFence' AND i.consumed_at IS NULL FOR UPDATE;
 SELECT b.* INTO target FROM security.uoa_binding_intents b WHERE b.id=(control->>'authorityRef')::uuid
  AND b.fence=control->>'authorityFence' AND b.session_id IS NULL AND b.principal_id=intent.principal_id
  AND b.subject_version=intent.subject_version AND b.uoa_subject=intent.uoa_subject
  AND b.external_org_id=intent.target_external_org_id AND b.external_team_id=intent.target_external_team_id
  AND b.provider_id=intent.provider_id AND b.uoa_token_version::text=control->>'uoaTokenVersion' FOR UPDATE;
 IF intent.id IS NULL OR target.id IS NULL OR intent.expires_at<=clock_timestamp()
  OR target.expires_at<=clock_timestamp() OR target.issuer_expires_at<=clock_timestamp()
  OR NOT security.original_team_switch_source(intent) THEN
  RAISE EXCEPTION 'Original Team switch source retired' USING ERRCODE='42501'; END IF;
 UPDATE security.team_switch_use_intents SET binding_intent_id=target.id WHERE id=intent.id;
 PERFORM 1 FROM public.auth_sessions s WHERE s.id=intent.original_session_id AND s.user_id=intent.principal_id
  AND s.scope_generation=intent.original_scope_generation AND s.revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT security.original_team_switch_source(intent) OR target.expires_at<=clock_timestamp()
  OR target.issuer_expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original Team switch source retired under lock' USING ERRCODE='42501'; END IF;
 SELECT r.id,r.user_agent,r.client_type INTO old_token FROM public.refresh_tokens r WHERE r.id=intent.family_head_id
  AND r.family_id=intent.family_id AND r.user_id=intent.principal_id AND r.session_id=intent.original_session_id
  AND r.revoked_at IS NULL FOR UPDATE;
 IF old_token.id IS NULL THEN RAISE EXCEPTION 'Original Team switch family changed' USING ERRCODE='42501'; END IF;
 expiry:=LEAST((input->>'expiresAt')::timestamptz,(encrypted->>'expiresAt')::timestamptz,
  target.issuer_expires_at,clock_timestamp()+interval '90 days');
 IF expiry<=clock_timestamp() THEN RAISE EXCEPTION 'Original Team switch successor expired' USING ERRCODE='42501'; END IF;
 next_generation:=intent.original_scope_generation+1;
 UPDATE public.auth_sessions SET selected_organization_id=target.organization_id,selected_team_id=target.team_id,
  scope_generation=next_generation WHERE id=intent.original_session_id AND user_id=intent.principal_id
  AND scope_generation=intent.original_scope_generation AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original Team switch lost its source' USING ERRCODE='42501'; END IF;
 UPDATE security.uoa_binding_intents SET session_id=intent.original_session_id WHERE id=target.id AND session_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original Team switch issuer was consumed' USING ERRCODE='42501'; END IF;
 INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,subject_version,organization_id,
  team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,provider_id,evidence_digest,expires_at)
 VALUES(intent.original_session_id,next_generation,intent.principal_id,intent.subject_version,target.organization_id,
  target.team_id,target.external_org_id,target.external_team_id,target.uoa_subject,target.uoa_token_version,
  target.provider_id,control->>'evidenceDigest',target.issuer_expires_at);
 UPDATE public.refresh_tokens SET revoked_at=COALESCE(revoked_at,clock_timestamp()),replay_protected_until=NULL
  WHERE family_id=intent.family_id AND session_id=intent.original_session_id AND user_id=intent.principal_id;
 INSERT INTO public.refresh_tokens(id,user_id,family_id,session_id,provider_id,provider_type,token_hash,expires_at,user_agent,client_type)
 VALUES(new_token_id,intent.principal_id,new_family_id,intent.original_session_id,target.provider_id,'uoa',
  input->>'successorHash',expiry,old_token.user_agent,old_token.client_type);
 INSERT INTO security.refresh_cookie_bindings(token_id,token_hash,session_id,scope_generation,principal_id,subject_version,
  organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,provider_id,provider_type,expires_at)
 VALUES(new_token_id,input->>'successorHash',intent.original_session_id,next_generation,intent.principal_id,intent.subject_version,
  target.organization_id,target.team_id,target.external_org_id,target.external_team_id,target.uoa_subject,target.uoa_token_version,
  target.provider_id,'uoa',expiry);
 INSERT INTO public.uoa_session_credentials(family_id,user_id,provider_id,subject,organization_id,team_id,token_version,config_url,
  refresh_token_hash,refresh_token_ciphertext,refresh_token_iv,refresh_token_auth_tag,refresh_token_expires_at,last_local_token_id,updated_at)
 VALUES(new_family_id,intent.principal_id,target.provider_id,target.uoa_subject,target.external_org_id,target.external_team_id,
  target.uoa_token_version,encrypted->>'configUrl',encrypted->>'hash',encrypted->>'ciphertext',encrypted->>'iv',
  encrypted->>'authTag',(encrypted->>'expiresAt')::timestamptz,new_token_id,clock_timestamp());
 UPDATE security.team_switch_use_intents SET consumed_at=clock_timestamp(),successor_token_id=new_token_id WHERE id=intent.id;
 source:=security.auth_recipient_session_binding(intent.original_session_id,next_generation,
  target.organization_id,target.team_id,intent.principal_id);
 IF source IS NULL OR (source->>'expires_at')::timestamptz<=clock_timestamp()
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  OR intent.expires_at<=clock_timestamp() OR target.expires_at<=clock_timestamp()
  OR target.issuer_expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original Team switch retired before return' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('source',jsonb_build_object('organizationId',target.organization_id,'teamId',target.team_id,
  'principalKind','user','principalId',intent.principal_id,'subjectVersion',intent.subject_version::text,
  'authorityKind','human_session','authorityRef',intent.original_session_id,'authorityFence',next_generation::text,
  'evidenceDigest',control->>'evidenceDigest','externalOrganizationId',target.external_org_id,
  'externalTeamId',target.external_team_id,'uoaSubject',target.uoa_subject,'uoaTokenVersion',target.uoa_token_version,
  'localOrganizationRole',NULL,'localTeamRole',NULL,'sourceMode','interactive',
  'expiresAt',LEAST((control->>'expiresAt')::bigint,floor(extract(epoch FROM target.issuer_expires_at)*1000)::bigint)),
  'cookieExpiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $consume$;
ALTER FUNCTION security.auth_consume_team_switch(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_consume_team_switch(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_consume_team_switch(jsonb) TO nessie_auth_control;

-- An in-flight switch and an independent family relay cannot consume one
-- issuer predecessor concurrently. Preserve every other fixed purpose body.
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_purpose_capability_v217_team_switch;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability_v217_team_switch(jsonb) FROM PUBLIC,nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_begin_purpose_capability_v217_team_switch'
 WHERE schema_name='security' AND object_kind='function' AND object_name='auth_begin_purpose_capability' AND signature='3802';
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $relay$
DECLARE result jsonb;
BEGIN
 result:=security.auth_begin_purpose_capability_v217_team_switch(input);
 IF input->>'purpose' IN ('own_uoa_personal_settings','push_recipient_personal_settings')
  AND result->>'familyId' IS NOT NULL AND EXISTS(SELECT 1 FROM security.team_switch_use_intents i
   WHERE i.family_id=(result->>'familyId')::uuid AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Original Team switch is busy' USING ERRCODE='40001'; END IF;
 RETURN result;
END $relay$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('original_team_switch_source','original_refresh_cookie_source','auth_begin_team_switch','auth_consume_team_switch',
  'auth_begin_purpose_capability_v217_team_switch','auth_begin_purpose_capability')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['auth_sessions','refresh_tokens','uoa_session_credentials']);
SELECT security.record_table_contracts('security',ARRAY['team_switch_use_intents']);
