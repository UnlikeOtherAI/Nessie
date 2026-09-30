-- A recipient's personal settings require that recipient's original OAuth family.
-- These private receipts contain auth metadata and encrypted handles, never profiles/settings.
CREATE TABLE security.push_registration_bindings (
 endpoint_kind text NOT NULL CHECK(endpoint_kind IN ('native','web')), endpoint_id uuid NOT NULL,
 installation_ref text NOT NULL CHECK(length(installation_ref) BETWEEN 1 AND 512),
 organization_id uuid NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES public.users(id),
 session_id uuid NOT NULL REFERENCES public.auth_sessions(id), scope_generation bigint NOT NULL CHECK(scope_generation>=0),
 family_id uuid NOT NULL, selection_generation text NOT NULL CHECK(selection_generation~'^[0-9a-f]{64}$'),
 handoff_generation bigint NOT NULL CHECK(handoff_generation>=0),
 created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 PRIMARY KEY(endpoint_kind,endpoint_id), FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id)
);
CREATE TABLE security.uoa_family_use_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), fence text NOT NULL DEFAULT encode(public.gen_random_bytes(32),'hex'),
 purpose text NOT NULL CHECK(purpose IN ('own_uoa_personal_settings','push_recipient_personal_settings')),
 request_control jsonb NOT NULL CHECK(jsonb_typeof(request_control)='object'),
 user_id uuid NOT NULL, organization_id uuid NOT NULL, team_id uuid NOT NULL,
 session_id uuid NOT NULL, scope_generation bigint NOT NULL, subject_version bigint NOT NULL,
 external_org_id text NOT NULL, external_team_id text NOT NULL, uoa_subject text NOT NULL, uoa_token_version bigint NOT NULL,
 family_id uuid NOT NULL, family_generation integer NOT NULL, predecessor_hash text NOT NULL,
 endpoint_kind text, endpoint_id uuid, selection_generation text,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, consumed_at timestamptz,
 CHECK(fence~'^[0-9a-f]{64}$' AND predecessor_hash~'^[0-9a-f]{64}$'),
 CHECK((purpose='own_uoa_personal_settings' AND endpoint_kind IS NULL AND endpoint_id IS NULL AND selection_generation IS NULL)
  OR (purpose='push_recipient_personal_settings' AND endpoint_kind IN ('native','web') AND endpoint_id IS NOT NULL
   AND selection_generation~'^[0-9a-f]{64}$'))
);
CREATE INDEX uoa_family_use_current_lease ON security.uoa_family_use_receipts(family_id,expires_at)
 WHERE consumed_at IS NULL;
DO $private$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['push_registration_bindings','uoa_family_use_receipts'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT ON security.%I TO nessie_auth_broker_owner',table_name);
  EXECUTE format('CREATE POLICY fixed_auth_private ON security.%I TO nessie_auth_broker_owner USING(true) WITH CHECK(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',table_name,'table','I');
 END LOOP;
END $private$;
GRANT UPDATE(consumed_at) ON security.uoa_family_use_receipts TO nessie_auth_broker_owner;
GRANT UPDATE(session_id,scope_generation,family_id,selection_generation,handoff_generation,organization_id,team_id,
 user_id,installation_ref,revoked_at) ON security.push_registration_bindings TO nessie_auth_broker_owner;

-- A saved request proof is accepted only from an immutable broker-created lease.
-- Native indexed claim predicates recheck current lease, original source and revocation.
CREATE FUNCTION security.auth_family_request_active(control jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $request$
DECLARE scope jsonb; fields jsonb; binding jsonb;
BEGIN
 IF control IS NULL OR control->>'operation'<>'auth_begin_purpose_capability'
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM statement_timestamp())*1000)::bigint THEN RETURN false; END IF;
 scope := jsonb_build_object('authorityKind',CASE control->>'kind' WHEN 'interactive_session' THEN 'human_session'
   WHEN 'credential_authority' THEN control->>'issuerId' END,'principalKind','user',
  'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion',
  'organizationId',control->>'organizationId','teamId',control->>'teamId',
  'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
  'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId');
 IF control->>'kind'='interactive_session' THEN binding := security.session_source_metadata(scope);
 ELSIF control->>'kind'='credential_authority' THEN binding := security.credential_source_metadata(scope);
 ELSIF control->>'kind' IN ('job_receipt','sweep_receipt') THEN
  fields := jsonb_build_array('','','','','','','',control->>'organizationId',control->>'teamId','user',
   control->>'principalId',control->>'subjectVersion',CASE control->>'kind' WHEN 'job_receipt' THEN 'job_claim' ELSE 'sweep_claim' END,
   control->>'authorityRef',control->>'authorityFence','','','',control->>'expiresAt');
  IF control->>'kind'='job_receipt' THEN
   IF to_regprocedure('security.job_authority_active(jsonb)') IS NULL THEN RETURN false; END IF;
   RETURN security.job_authority_active(fields);
  END IF;
  IF to_regprocedure('security.sweep_authority_active(jsonb)') IS NULL THEN RETURN false; END IF;
  RETURN security.sweep_authority_active(fields);
 ELSE RETURN false; END IF;
 RETURN binding IS NOT NULL AND binding->>'uoa_subject'=control->>'uoaSubject'
  AND binding->>'uoa_token_version'=control->>'uoaTokenVersion';
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $request$;
ALTER FUNCTION security.auth_family_request_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_family_request_active(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_family_request_active(jsonb) TO nessie_auth_broker_owner;

CREATE FUNCTION security.auth_recipient_session_binding(session_id uuid,scope_generation bigint,
 organization_id uuid,team_id uuid,user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $binding$
DECLARE binding security.session_authority_bindings;
BEGIN
 SELECT b.* INTO binding FROM security.session_authority_bindings b
  JOIN public.auth_sessions s ON s.id=b.session_id JOIN public.users u ON u.id=b.principal_id
  JOIN public.teams t ON t.id=b.team_id AND t.organization_id=b.organization_id
  JOIN public.organizations o ON o.id=b.organization_id
  WHERE b.session_id=auth_recipient_session_binding.session_id AND b.scope_generation=auth_recipient_session_binding.scope_generation
   AND b.organization_id=auth_recipient_session_binding.organization_id AND b.team_id=auth_recipient_session_binding.team_id
   AND b.principal_id=auth_recipient_session_binding.user_id AND b.uoa_subject IS NOT NULL AND b.expires_at>statement_timestamp()
   AND s.user_id=b.principal_id AND s.revoked_at IS NULL AND s.scope_generation=b.scope_generation
   AND s.selected_organization_id=b.organization_id AND s.selected_team_id=b.team_id
   AND u.token_version=b.subject_version AND u.uoa_sub=b.uoa_subject
   AND o.external_org_id=b.external_org_id AND t.external_org_id=b.external_org_id
   AND t.external_team_id=b.external_team_id AND NOT t.system_managed;
 RETURN CASE WHEN binding.session_id IS NULL THEN NULL ELSE to_jsonb(binding) END;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $binding$;
ALTER FUNCTION security.auth_recipient_session_binding(uuid,bigint,uuid,uuid,uuid) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_recipient_session_binding(uuid,bigint,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_recipient_session_binding(uuid,bigint,uuid,uuid,uuid) TO nessie_auth_broker_owner;

GRANT SELECT(id,organization_id,user_id,inactive_at) ON public.device_tokens TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,user_id) ON public.web_push_subscriptions TO nessie_auth_broker_owner;
CREATE POLICY fixed_registered_endpoint_metadata ON public.device_tokens FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_begin_purpose_capability','auth_consume_purpose_capability'));
CREATE POLICY fixed_registered_endpoint_metadata ON public.web_push_subscriptions FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_begin_purpose_capability','auth_consume_purpose_capability'));
CREATE FUNCTION security.auth_registered_endpoint_active(registration security.push_registration_bindings) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $endpoint$
BEGIN
 IF registration.endpoint_id IS NULL OR registration.revoked_at IS NOT NULL THEN RETURN false; END IF;
 IF registration.endpoint_kind='native' THEN
  RETURN EXISTS(SELECT 1 FROM public.device_tokens d WHERE d.id=registration.endpoint_id
   AND d.organization_id=registration.organization_id AND d.user_id=registration.user_id AND d.inactive_at IS NULL);
 ELSIF registration.endpoint_kind='web' THEN
  RETURN EXISTS(SELECT 1 FROM public.web_push_subscriptions w WHERE w.id=registration.endpoint_id
   AND w.organization_id=registration.organization_id AND w.user_id=registration.user_id);
 END IF;
 RETURN false;
END $endpoint$;
ALTER FUNCTION security.auth_registered_endpoint_active(security.push_registration_bindings) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_registered_endpoint_active(security.push_registration_bindings) FROM PUBLIC;

CREATE FUNCTION security.auth_family_receipt_active(receipt security.uoa_family_use_receipts) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
DECLARE binding jsonb;
BEGIN
 IF receipt.id IS NULL OR receipt.expires_at<=statement_timestamp()
  OR NOT security.auth_family_request_active(receipt.request_control) THEN RETURN false; END IF;
 binding := security.auth_recipient_session_binding(receipt.session_id,receipt.scope_generation,
  receipt.organization_id,receipt.team_id,receipt.user_id);
 RETURN binding IS NOT NULL AND binding->>'subject_version'=receipt.subject_version::text
  AND binding->>'uoa_token_version'=receipt.uoa_token_version::text AND binding->>'uoa_subject'=receipt.uoa_subject
  AND (receipt.endpoint_id IS NULL OR EXISTS(SELECT 1 FROM security.push_registration_bindings b
   WHERE b.endpoint_kind=receipt.endpoint_kind AND b.endpoint_id=receipt.endpoint_id
    AND b.selection_generation=receipt.selection_generation AND b.revoked_at IS NULL
    AND b.user_id=receipt.user_id AND b.organization_id=receipt.organization_id AND b.team_id=receipt.team_id
    AND b.session_id=receipt.session_id AND b.scope_generation=receipt.scope_generation AND b.family_id=receipt.family_id
    AND security.auth_registered_endpoint_active(b)));
END $active$;
ALTER FUNCTION security.auth_family_receipt_active(security.uoa_family_use_receipts) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_family_receipt_active(security.uoa_family_use_receipts) FROM PUBLIC;

GRANT SELECT(id,user_id,family_id,session_id,provider_id,provider_type,expires_at,revoked_at) ON public.refresh_tokens
 TO nessie_auth_broker_owner;
GRANT SELECT(family_id,user_id,provider_id,subject,organization_id,team_id,token_version,config_url,
 refresh_token_hash,refresh_token_ciphertext,refresh_token_iv,refresh_token_auth_tag,refresh_token_expires_at,
 last_local_token_id,generation) ON public.uoa_session_credentials TO nessie_auth_broker_owner;
GRANT UPDATE(refresh_token_hash,refresh_token_ciphertext,refresh_token_iv,refresh_token_auth_tag,
 refresh_token_expires_at,generation,updated_at) ON public.uoa_session_credentials TO nessie_auth_broker_owner;
CREATE POLICY fixed_family_use_token ON public.refresh_tokens FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_begin_purpose_capability','auth_consume_purpose_capability'));
CREATE POLICY fixed_family_use_handle_read ON public.uoa_session_credentials FOR SELECT TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_begin_purpose_capability','auth_consume_purpose_capability'));
CREATE POLICY fixed_family_use_handle_cas ON public.uoa_session_credentials FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_consume_purpose_capability'
  AND security.current_control()->>'issuerId'='nessie.uoa.family-use.v1')
 WITH CHECK(security.current_control()->>'operation'='auth_consume_purpose_capability'
  AND security.current_control()->>'issuerId'='nessie.uoa.family-use.v1');

CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $begin$
DECLARE control jsonb := security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 binding jsonb; registration security.push_registration_bindings; credential record; receipt security.uoa_family_use_receipts;
 requested_purpose text := input->>'purpose'; recipient uuid; expiry timestamptz; source jsonb;
BEGIN
 IF jsonb_typeof(input->'purpose') IS DISTINCT FROM 'string'
  OR requested_purpose NOT IN ('own_uoa_personal_settings','push_recipient_personal_settings')
  OR input-'_controlAssertion'-ARRAY['purpose','userId','receiptId','receiptFence']<>'{}'::jsonb
  OR NOT security.auth_family_request_active(control) THEN
  RAISE EXCEPTION 'Personal settings authority refused' USING ERRCODE='42501'; END IF;
 IF input ? 'receiptId' OR input ? 'receiptFence' THEN
  IF input ? 'userId' OR jsonb_typeof(input->'receiptId') IS DISTINCT FROM 'string'
   OR input->>'receiptId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR jsonb_typeof(input->'receiptFence') IS DISTINCT FROM 'string'
   OR input->>'receiptFence' !~ '^[0-9a-f]{64}$' THEN
   RAISE EXCEPTION 'Closed receipt confirmation required' USING ERRCODE='42501'; END IF;
  SELECT * INTO receipt FROM security.uoa_family_use_receipts r WHERE r.id=(input->>'receiptId')::uuid
   AND r.fence=input->>'receiptFence' AND r.purpose=requested_purpose AND r.consumed_at IS NOT NULL;
  IF receipt.id IS NULL OR NOT security.auth_family_receipt_active(receipt)
   OR receipt.request_control->>'kind' IS DISTINCT FROM control->>'kind'
   OR receipt.request_control->>'principalId' IS DISTINCT FROM control->>'principalId'
   OR receipt.request_control->>'subjectVersion' IS DISTINCT FROM control->>'subjectVersion'
   OR receipt.request_control->>'organizationId' IS DISTINCT FROM control->>'organizationId'
   OR receipt.request_control->>'teamId' IS DISTINCT FROM control->>'teamId'
   OR receipt.request_control->>'authorityRef' IS DISTINCT FROM control->>'authorityRef'
   OR receipt.request_control->>'authorityFence' IS DISTINCT FROM control->>'authorityFence' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('confirmed',true);
 END IF;
 IF requested_purpose='own_uoa_personal_settings' THEN
  IF input ? 'userId' THEN
   RAISE EXCEPTION 'Own interactive session required' USING ERRCODE='42501'; END IF;
  IF control->>'kind'='interactive_session' THEN
   binding := security.auth_recipient_session_binding((control->>'authorityRef')::uuid,(control->>'authorityFence')::bigint,
    (control->>'organizationId')::uuid,(control->>'teamId')::uuid,(control->>'principalId')::uuid);
  ELSIF control->>'kind'='job_receipt' AND to_regprocedure('security.claim_control_source_metadata(jsonb)') IS NOT NULL THEN
   source := security.claim_control_source_metadata(control);
   IF source->>'sourceMode' IS DISTINCT FROM 'interactive' OR source->>'issuingAuthorityKind' IS DISTINCT FROM 'human_session' THEN
    RAISE EXCEPTION 'Original interactive source required' USING ERRCODE='42501'; END IF;
   binding := security.auth_recipient_session_binding((source->>'issuingAuthorityRef')::uuid,
    (source->>'issuingAuthorityFence')::bigint,(control->>'organizationId')::uuid,(control->>'teamId')::uuid,
    (control->>'principalId')::uuid);
  ELSE RAISE EXCEPTION 'Own interactive session required' USING ERRCODE='42501'; END IF;
 ELSE
  IF jsonb_typeof(input->'userId') IS DISTINCT FROM 'string'
   OR input->>'userId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   RAISE EXCEPTION 'Recipient reference required' USING ERRCODE='42501'; END IF;
  recipient := (input->>'userId')::uuid;
  -- Use one explicit currently selected installation, never the recipient's latest login/family.
  -- Other registrations must renew independently; expired/revoked rows cannot supply a fallback.
  SELECT b.* INTO registration FROM security.push_registration_bindings b
   WHERE b.organization_id=(control->>'organizationId')::uuid AND b.team_id=(control->>'teamId')::uuid
    AND b.user_id=recipient AND b.revoked_at IS NULL
    AND security.auth_registered_endpoint_active(b)
    AND security.auth_recipient_session_binding(b.session_id,b.scope_generation,b.organization_id,b.team_id,b.user_id) IS NOT NULL
   ORDER BY b.endpoint_kind,b.endpoint_id LIMIT 1;
  IF registration.endpoint_id IS NULL THEN RETURN NULL; END IF;
  binding := security.auth_recipient_session_binding(registration.session_id,registration.scope_generation,
   registration.organization_id,registration.team_id,registration.user_id);
 END IF;
 IF binding IS NULL THEN RETURN NULL; END IF;
 SELECT c.family_id,c.generation,c.refresh_token_hash,c.config_url,c.refresh_token_ciphertext,c.refresh_token_iv,
  c.refresh_token_auth_tag,c.refresh_token_expires_at,r.expires_at AS local_expires_at
 INTO STRICT credential FROM public.uoa_session_credentials c
  JOIN public.refresh_tokens r ON r.id=c.last_local_token_id AND r.family_id=c.family_id AND r.user_id=c.user_id
   AND r.session_id=(binding->>'session_id')::uuid AND r.revoked_at IS NULL AND r.expires_at>statement_timestamp()
   AND r.provider_id=c.provider_id AND r.provider_type='uoa'
  WHERE c.user_id=(binding->>'principal_id')::uuid AND c.provider_id=binding->>'provider_id'
   AND c.subject=binding->>'uoa_subject' AND c.organization_id=binding->>'external_org_id'
   AND c.team_id=binding->>'external_team_id' AND c.token_version::text=binding->>'uoa_token_version'
   AND c.refresh_token_expires_at>statement_timestamp()
   AND (requested_purpose='own_uoa_personal_settings' OR c.family_id=registration.family_id);
 IF credential.family_id IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||credential.family_id::text,0));
 IF EXISTS(SELECT 1 FROM security.uoa_family_use_receipts r WHERE r.family_id=credential.family_id
  AND r.consumed_at IS NULL AND r.expires_at>statement_timestamp()) THEN RETURN NULL; END IF;
 -- Re-read under the shared family lock; a completed local rotation cannot be missed.
 IF NOT EXISTS(SELECT 1 FROM public.uoa_session_credentials c WHERE c.family_id=credential.family_id
  AND c.generation=credential.generation AND c.refresh_token_hash=credential.refresh_token_hash) THEN RETURN NULL; END IF;
 expiry := LEAST(statement_timestamp()+interval '20 seconds',to_timestamp((control->>'expiresAt')::numeric/1000),
  (binding->>'expires_at')::timestamptz,credential.local_expires_at,credential.refresh_token_expires_at);
 INSERT INTO security.uoa_family_use_receipts(purpose,request_control,user_id,organization_id,team_id,session_id,
  scope_generation,subject_version,external_org_id,external_team_id,uoa_subject,uoa_token_version,family_id,
  family_generation,predecessor_hash,endpoint_kind,endpoint_id,selection_generation,expires_at)
 VALUES(requested_purpose,control,(binding->>'principal_id')::uuid,(binding->>'organization_id')::uuid,(binding->>'team_id')::uuid,
  (binding->>'session_id')::uuid,(binding->>'scope_generation')::bigint,(binding->>'subject_version')::bigint,
  binding->>'external_org_id',binding->>'external_team_id',binding->>'uoa_subject',(binding->>'uoa_token_version')::bigint,
  credential.family_id,credential.generation,credential.refresh_token_hash,registration.endpoint_kind,registration.endpoint_id,
  registration.selection_generation,expiry) RETURNING * INTO receipt;
 RETURN jsonb_build_object('id',receipt.id,'fence',receipt.fence,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint,
  'familyId',receipt.family_id,'familyGeneration',receipt.family_generation,'predecessorHash',receipt.predecessor_hash,
  'userId',receipt.user_id,'sessionId',receipt.session_id,'scopeGeneration',receipt.scope_generation::text,
  'organizationId',receipt.organization_id,'teamId',receipt.team_id,'configUrl',credential.config_url,
  'identity',jsonb_build_object('subject',receipt.uoa_subject,'organizationId',receipt.external_org_id,
   'teamId',receipt.external_team_id,'tokenVersion',receipt.uoa_token_version),
  'encrypted',jsonb_build_object('ciphertext',credential.refresh_token_ciphertext,'iv',credential.refresh_token_iv,
   'authTag',credential.refresh_token_auth_tag));
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $begin$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.auth_consume_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $consume$
DECLARE control jsonb := security.require_control(input,'auth_consume_purpose_capability','nessie_auth_control');
 receipt security.uoa_family_use_receipts; binding jsonb; changed integer;
BEGIN
 IF input-'_controlAssertion'-ARRAY['purpose','receiptId','receiptFence','refreshTokenHash','encrypted','refreshTokenExpiresAt']<>'{}'::jsonb
  OR jsonb_typeof(input->'purpose') IS DISTINCT FROM 'string'
  OR input->>'purpose' NOT IN ('own_uoa_personal_settings','push_recipient_personal_settings')
  OR control->>'kind'<>'verified_uoa_binding' OR control->>'issuerId'<>'nessie.uoa.family-use.v1'
  OR input->>'receiptId' IS DISTINCT FROM control->>'authorityRef'
  OR input->>'receiptFence' IS DISTINCT FROM control->>'authorityFence'
  OR jsonb_typeof(input->'refreshTokenHash') IS DISTINCT FROM 'string'
  OR input->>'refreshTokenHash' !~ '^[0-9a-f]{64}$' OR jsonb_typeof(input->'encrypted') IS DISTINCT FROM 'object'
  OR (input->'encrypted')-ARRAY['ciphertext','iv','authTag']<>'{}'::jsonb
  OR jsonb_typeof(input->'encrypted'->'ciphertext') IS DISTINCT FROM 'string'
  OR length(input->'encrypted'->>'ciphertext') NOT BETWEEN 1 AND 65536
  OR jsonb_typeof(input->'encrypted'->'iv') IS DISTINCT FROM 'string'
  OR jsonb_typeof(input->'encrypted'->'authTag') IS DISTINCT FROM 'string'
  OR input->'encrypted'->>'iv' !~ '^[0-9a-f]{24}$' OR input->'encrypted'->>'authTag' !~ '^[0-9a-f]{32}$'
  OR jsonb_typeof(input->'refreshTokenExpiresAt') IS DISTINCT FROM 'number' THEN
  RAISE EXCEPTION 'Family successor proof refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM security.uoa_family_use_receipts r WHERE r.id=(control->>'authorityRef')::uuid
  AND r.fence=control->>'authorityFence' AND r.purpose=input->>'purpose' AND r.consumed_at IS NULL
  AND r.expires_at>statement_timestamp() FOR UPDATE;
 IF receipt.id IS NULL OR receipt.uoa_subject IS DISTINCT FROM control->>'uoaSubject'
  OR receipt.uoa_token_version::text IS DISTINCT FROM control->>'uoaTokenVersion'
  OR receipt.external_org_id IS DISTINCT FROM control->>'externalOrganizationId'
  OR receipt.external_team_id IS DISTINCT FROM control->>'externalTeamId'
  OR NOT security.auth_family_request_active(receipt.request_control) THEN
  RAISE EXCEPTION 'Original family authority changed' USING ERRCODE='42501'; END IF;
 IF NOT security.auth_family_receipt_active(receipt) THEN
  RAISE EXCEPTION 'Recipient family authority changed' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||receipt.family_id::text,0));
 UPDATE public.uoa_session_credentials c SET refresh_token_hash=input->>'refreshTokenHash',
  refresh_token_ciphertext=input->'encrypted'->>'ciphertext',refresh_token_iv=input->'encrypted'->>'iv',
  refresh_token_auth_tag=input->'encrypted'->>'authTag',
  refresh_token_expires_at=to_timestamp((input->>'refreshTokenExpiresAt')::numeric/1000),
  generation=c.generation+1,updated_at=statement_timestamp()
 WHERE c.family_id=receipt.family_id AND c.user_id=receipt.user_id AND c.generation=receipt.family_generation
  AND c.refresh_token_hash=receipt.predecessor_hash AND c.subject=receipt.uoa_subject
  AND c.token_version=receipt.uoa_token_version AND c.organization_id=receipt.external_org_id AND c.team_id=receipt.external_team_id
  AND to_timestamp((input->>'refreshTokenExpiresAt')::numeric/1000)>statement_timestamp()
  AND EXISTS(SELECT 1 FROM public.refresh_tokens r WHERE r.id=c.last_local_token_id AND r.family_id=c.family_id
   AND r.user_id=receipt.user_id AND r.session_id=receipt.session_id AND r.revoked_at IS NULL AND r.expires_at>statement_timestamp());
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Family successor compare-and-swap refused' USING ERRCODE='42501'; END IF;
 UPDATE security.uoa_family_use_receipts SET consumed_at=statement_timestamp() WHERE id=receipt.id;
 RETURN jsonb_build_object('consumed',true,'familyGeneration',receipt.family_generation+1);
END $consume$;
ALTER FUNCTION security.auth_consume_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_consume_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_consume_purpose_capability(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('auth_family_request_active','auth_recipient_session_binding','auth_registered_endpoint_active',
  'auth_family_receipt_active',
  'auth_begin_purpose_capability','auth_consume_purpose_capability');
SELECT security.record_table_contracts('security',ARRAY['push_registration_bindings','uoa_family_use_receipts']);
SELECT security.record_table_contracts('public',ARRAY['refresh_tokens','uoa_session_credentials','device_tokens','web_push_subscriptions']);
