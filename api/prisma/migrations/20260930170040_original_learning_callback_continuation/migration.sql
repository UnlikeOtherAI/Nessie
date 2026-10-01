CREATE OR REPLACE FUNCTION security.control_frame(wire text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $verify$
DECLARE encoded text; bytes bytea; fields jsonb; key bytea; deployment security.scope_deployments;
  issued_ms bigint; expiry_ms bigint; now_ms bigint;
BEGIN
  IF wire IS NULL OR length(wire)>8192 OR wire !~ '^[A-Za-z0-9_-]+\.[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  encoded := translate(split_part(wire,'.',1),'-_','+/');
  bytes := decode(encoded || repeat('=',(4-length(encoded)%4)%4),'base64');
  fields := convert_from(bytes,'UTF8')::jsonb;
  IF jsonb_typeof(fields)<>'array' OR jsonb_array_length(fields)<>27
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE jsonb_typeof(f)<>'string' OR length(f#>>'{}')>512)
    OR fields->>0<>'1' OR fields->>1 NOT IN ('nessie.auth-control.transaction.v1',
      'nessie.policy-control.transaction.v1','nessie.descriptor-control.transaction.v1',
      'nessie.dispatch-control.transaction.v1')
    OR fields->>7 !~ '^(auth|policy|descriptor|dispatch)_[a-z_]+$'
    OR fields->>8 !~ '^[0-9a-f]{64}$' OR fields->>22 !~ '^[0-9a-f]{64}$'
    OR fields->>25 !~ '^[0-9a-f-]{36}$' OR fields->>26 !~ '^[A-Za-z0-9_.-]{1,64}$'
    OR fields->>9 NOT IN ('interactive_session','session_probe','verified_uoa_binding','local_install',
      'refresh_family','credential_bearer','job_receipt','local_login','credential_authority',
      'deployment_service','worker_boot','sweep_receipt','policy_source','remember_source_request') THEN RETURN NULL; END IF;
  SELECT * INTO deployment FROM security.scope_deployments WHERE singleton AND active;
  SELECT key_material INTO key FROM security.scope_signing_keys WHERE key_id=fields->>26
    AND revoked_at IS NULL AND not_before<=statement_timestamp() AND expires_at>statement_timestamp();
  IF key IS NULL OR deployment.audience IS NULL
    OR encode(public.hmac(bytes,key,'sha256'),'hex')<>split_part(wire,'.',2)
    OR fields->>2<>deployment.audience OR fields->>3<>current_database()
    OR fields->>3<>deployment.database_name::text OR fields->>4<>deployment.database_oid::text
    OR deployment.database_oid<>(SELECT oid FROM pg_database WHERE datname=current_database())
    OR fields->>5<>pg_backend_pid()::text OR fields->>6<>pg_current_xact_id()::text THEN RETURN NULL; END IF;
  issued_ms := (fields->>23)::bigint; expiry_ms := (fields->>24)::bigint;
  now_ms := floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
  IF issued_ms>now_ms+1000 OR issued_ms<now_ms-30000 OR expiry_ms<=now_ms
    OR expiry_ms<=issued_ms OR expiry_ms-issued_ms>30000 THEN RETURN NULL; END IF;
  IF (fields->>9<>'policy_source' AND ((fields->>12='')<>(fields->>13='') OR (fields->>16='')<>(fields->>17='')))
    OR (fields->>18='')<>(fields->>19='') OR (fields->>11<>'' AND fields->>11 !~ '^\d+$')
    OR (fields->>19<>'' AND fields->>19 !~ '^\d+$') THEN RETURN NULL; END IF;
  IF fields->>9 IN ('interactive_session','session_probe','job_receipt','credential_authority','sweep_receipt')
    AND EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,13,14,15]) i WHERE fields->>i='') THEN RETURN NULL; END IF;
  IF fields->>9='session_probe' AND fields->>20<>'' THEN RETURN NULL; END IF;
  IF fields->>9='credential_authority' AND fields->>21 NOT IN ('agent_credential','voice_credential') THEN RETURN NULL; END IF;
  IF fields->>9 IN ('local_install','local_login','credential_bearer','deployment_service')
    AND EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,13,14,15,16,17,18,19,20]) i WHERE fields->>i<>'') THEN RETURN NULL; END IF;
  IF fields->>9='deployment_service' AND fields->>21<>'nessie.deployment.service.v1' THEN RETURN NULL; END IF;
  IF fields->>9='worker_boot' AND (fields->>21<>'dispatch' OR fields->>10='' OR fields->>14=''
    OR fields->>15 !~ '^\d+$' OR EXISTS(SELECT 1 FROM unnest(ARRAY[11,12,13,16,17,18,19,20]) i
      WHERE fields->>i<>'')) THEN RETURN NULL; END IF;
  IF fields->>9='verified_uoa_binding'
    AND EXISTS(SELECT 1 FROM unnest(ARRAY[14,15,16,17,18,19]) i WHERE fields->>i='') THEN RETURN NULL; END IF;
  IF fields->>9='policy_source' AND (fields->>21<>'nessie.org-policy.relay.v1'
    OR EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,14,15]) i WHERE fields->>i='')
    OR fields->>13<>'' OR fields->>17<>'' OR fields->>15 !~ '^[0-9a-f]{64}$'
    OR (fields->>16='')<>(fields->>18='') OR fields->>20 NOT IN ('owner','admin')) THEN RETURN NULL; END IF;
  IF fields->>9='remember_source_request' AND (fields->>21<>'nessie.remember.source-request.v1'
    OR fields->>14 !~ '^[0-9a-f-]{36}$' OR fields->>15=''
    OR EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,13,16,17,18,19,20]) i WHERE fields->>i<>'')) THEN RETURN NULL; END IF;
  RETURN fields;
EXCEPTION WHEN data_exception OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN NULL;
END $verify$;
ALTER FUNCTION security.control_frame(text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.control_frame(text) FROM PUBLIC;


GRANT UPDATE(id) ON public.agent_reminders TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.agent_reminders FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.agent_ticket_work TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.agent_ticket_work FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.agent_todos TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.agent_todos FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.agent_triggers TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.agent_triggers FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.board_source_connections TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.board_source_connections FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.board_sources TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.board_sources FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.comms_connections TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.comms_connections FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.comms_endpoints TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.comms_endpoints FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.comms_meta_page_connections TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.comms_meta_page_connections FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.dashboard_data_sources TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.dashboard_data_sources FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.executor_standing_policies TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.executor_standing_policies FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.gmail_draft_actions TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.gmail_draft_actions FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.mailbox_send_actions TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.mailbox_send_actions FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.outcome_jobs TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.outcome_jobs FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.product_integration_runs TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.product_integration_runs FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.product_team_enablements TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.product_team_enablements FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.task_sets TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.task_sets FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.workflow_installations TO nessie_scope_verifier;
CREATE POLICY learning_original_source_lock ON public.workflow_installations FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false);
-- Private fixed-purpose continuation metadata, captured only inside the original content frame.
CREATE TABLE security.learning_callback_sources (
 grant_id uuid PRIMARY KEY REFERENCES public.learning_source_grants(id), grant_epoch uuid NOT NULL DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL, subject_version bigint NOT NULL,
 authority_kind text NOT NULL CHECK(authority_kind IN ('human_session','job_claim')),
 authority_ref uuid NOT NULL, authority_fence text NOT NULL, original_expires_at timestamptz NOT NULL,
 external_org_id text NOT NULL, external_team_id text NOT NULL, uoa_subject text NOT NULL, uoa_token_version bigint NOT NULL,
 agent_id uuid NOT NULL, destination_id text NOT NULL, endpoint text NOT NULL, operation text NOT NULL,
 outbound_hash text NOT NULL CHECK(outbound_hash~'^[0-9a-f]{64}$'),
 binding_hash text NOT NULL CHECK(binding_hash~'^[0-9a-f]{64}$'),
 checks_remaining integer NOT NULL DEFAULT 100 CHECK(checks_remaining BETWEEN 0 AND 100),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, last_checked_at timestamptz,
 FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id),
 UNIQUE(grant_id,grant_epoch), CHECK(expires_at<=original_expires_at)
);
ALTER TABLE security.learning_callback_sources OWNER TO nessie_auth_broker_owner;
ALTER TABLE security.learning_callback_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.learning_callback_sources FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.learning_callback_sources FROM PUBLIC;
GRANT SELECT ON security.learning_callback_sources TO nessie_scope_verifier,nessie_dispatch_broker_owner;
CREATE POLICY fixed_learning_callback_metadata ON security.learning_callback_sources
 TO nessie_auth_broker_owner,nessie_scope_verifier,nessie_dispatch_broker_owner USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','learning_callback_sources','table','I');

-- Only these original metadata columns are available to the private verifier; never actor/request/binding bytes.
GRANT SELECT(id,isolation_state,organization_id,team_id,user_id,agent_id,original_authority_kind,original_authority_ref,
 original_authority_fence,original_subject_version,original_expires_at,expires_at)
 ON public.learning_source_grants TO nessie_scope_verifier;
CREATE POLICY fixed_learning_grant_metadata ON public.learning_source_grants FOR SELECT TO nessie_scope_verifier USING(true);
-- Source row locks are private to this verifier and cannot be acquired through a serving tuple.
GRANT UPDATE(id) ON public.auth_sessions TO nessie_scope_verifier;
CREATE POLICY learning_original_session_lock ON public.auth_sessions FOR UPDATE TO nessie_scope_verifier
 USING(true) WITH CHECK(false);
GRANT UPDATE(id) ON public.users TO nessie_scope_verifier;
CREATE POLICY learning_original_person_lock ON public.users FOR UPDATE TO nessie_scope_verifier
 USING(true) WITH CHECK(false);
DO $credential_locks$ DECLARE table_name text; BEGIN
 FOREACH table_name IN ARRAY ARRAY['agent_access_credentials','voice_device_credentials','voice_installations'] LOOP
  EXECUTE format('GRANT UPDATE(id) ON public.%I TO nessie_scope_verifier',table_name);
  EXECUTE format('CREATE POLICY learning_original_credential_lock ON public.%I FOR UPDATE TO nessie_scope_verifier USING(true) WITH CHECK(false)',table_name);
 END LOOP;
END $credential_locks$;
GRANT UPDATE(id) ON security.source_authority_grants TO nessie_dispatch_broker_owner;
CREATE POLICY learning_original_source_lock ON security.source_authority_grants FOR UPDATE TO nessie_dispatch_broker_owner
 USING(true) WITH CHECK(false);

CREATE FUNCTION security.learning_lock_original_issuer(grant_id uuid,fence text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $issuer$
DECLARE g security.source_authority_grants; expiry timestamptz; voice record; source_id uuid; source_table text;
BEGIN
 SELECT * INTO g FROM security.source_authority_grants WHERE id=grant_id AND grant_fence=fence;
 IF g.id IS NULL OR g.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
 IF g.mode='configured' THEN
  source_table:=security.configured_source_table(g.source_kind);
  IF source_table IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT id FROM public.%I WHERE id=$1 AND organization_id=$2 AND team_id=$3
   AND isolation_state=''active'' AND source_authority_generation=$4 AND source_authority_ref=$5
   AND source_authority_fence=$6 FOR SHARE',source_table) INTO source_id
   USING g.source_ref,g.organization_id,g.team_id,g.source_generation,g.id,g.grant_fence;
  IF source_id IS NULL THEN RETURN NULL; END IF;
  IF g.source_kind='board_source' THEN
   PERFORM 1 FROM public.board_source_connections c JOIN public.board_sources b ON b.connection_id=c.id
    WHERE b.id=source_id AND c.organization_id=g.organization_id AND c.team_id=g.team_id
     AND c.isolation_state='active' FOR SHARE OF c;
   IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  IF NOT COALESCE((security.configured_source_metadata(g.source_kind,g.source_ref)->>'active')::boolean,false)
   THEN RETURN NULL; END IF;
 END IF;
 IF g.issuing_authority_kind='human_session' THEN
  PERFORM 1 FROM public.auth_sessions WHERE id=g.issuing_authority_ref AND user_id=g.authorizer_user_id
   AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  expiry:='infinity'::timestamptz;
 ELSIF g.issuing_authority_kind='agent_credential' THEN
  SELECT expires_at INTO expiry FROM public.agent_access_credentials WHERE id=g.issuing_authority_ref
   AND user_id=g.authorizer_user_id AND organization_id=g.organization_id AND team_id=g.team_id
   AND token_version::text=g.issuing_authority_fence AND token_version=g.subject_version
   AND revoked_at IS NULL AND isolation_state='active' FOR SHARE;
 ELSIF g.issuing_authority_kind='voice_credential' THEN
  SELECT expires_at,installation_id,session_id INTO voice FROM public.voice_device_credentials
   WHERE id=g.issuing_authority_ref AND user_id=g.authorizer_user_id AND organization_id=g.organization_id
    AND team_id=g.team_id AND token_version::text=g.issuing_authority_fence AND token_version=g.subject_version
    AND revoked_at IS NULL AND isolation_state='active' FOR SHARE;
  IF voice.installation_id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.voice_installations WHERE id=voice.installation_id AND user_id=g.authorizer_user_id
   AND organization_id=g.organization_id AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.auth_sessions WHERE id::text=voice.session_id AND user_id=g.authorizer_user_id
   AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  expiry:=voice.expires_at;
 ELSE RETURN NULL; END IF;
 IF expiry IS NULL THEN RETURN NULL; END IF;
 expiry:=LEAST(expiry,COALESCE(g.expires_at,'infinity'::timestamptz));
 IF expiry IS NULL OR expiry<=clock_timestamp() OR NOT security.source_authority_active(g.id,g.grant_fence,
  g.organization_id,g.team_id,g.principal_kind,g.principal_id,g.subject_version::text) THEN RETURN NULL; END IF;
 RETURN expiry;
END $issuer$;
ALTER FUNCTION security.learning_lock_original_issuer(uuid,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.learning_lock_original_issuer(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_lock_original_issuer(uuid,text) TO nessie_dispatch_broker_owner;

CREATE FUNCTION security.learning_original_job_record(source security.learning_callback_sources) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $job$
DECLARE fields jsonb; receipt security.job_claim_receipts; origin jsonb; boot security.worker_boot_receipts; expiry timestamptz;
BEGIN
 fields:=jsonb_build_array('','','','','','','',source.organization_id,source.team_id,'user',source.user_id,
  source.subject_version::text,'job_claim',source.authority_ref,source.authority_fence,'','','',
  floor(extract(epoch FROM source.expires_at)*1000)::bigint);
 receipt:=security.job_bound_receipt(fields);
 IF receipt.id IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM security.source_authority_grants WHERE id=receipt.source_authority_ref FOR SHARE;
 PERFORM 1 FROM security.job_claim_receipts WHERE id=receipt.id AND fence=receipt.fence FOR SHARE;
 SELECT * INTO boot FROM security.worker_boot_receipts WHERE id=receipt.worker_boot_id FOR SHARE;
 PERFORM 1 FROM public.queue_jobs WHERE id=receipt.queue_job_id FOR SHARE;
 expiry:=security.learning_lock_original_issuer(receipt.source_authority_ref,receipt.source_authority_fence);
 IF expiry IS NULL OR boot.id IS NULL OR boot.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
 expiry:=LEAST(expiry,boot.expires_at,source.expires_at,receipt.lease_expires_at,receipt.admission_expires_at);
 IF expiry<=clock_timestamp() THEN RETURN NULL; END IF;
 origin:=security.source_authority_record(receipt.source_authority_ref,receipt.source_authority_fence);
 IF origin IS NULL OR origin->>'uoaSubject' IS DISTINCT FROM source.uoa_subject
  OR origin->>'uoaTokenVersion' IS DISTINCT FROM source.uoa_token_version::text
  OR origin->>'externalOrganizationId' IS DISTINCT FROM source.external_org_id
  OR origin->>'externalTeamId' IS DISTINCT FROM source.external_team_id
  OR NOT security.job_authority_active(fields) THEN RETURN NULL; END IF;
 RETURN (origin-ARRAY['sourceKind','sourceRef','sourceGeneration','sourceAuthorityRef','sourceAuthorityFence',
  'authorizerUserId','issuingAuthorityKind','issuingAuthorityRef','issuingAuthorityFence'])
  ||jsonb_build_object('authorityKind','job_claim','authorityRef',receipt.id,'authorityFence',receipt.fence,
   'evidenceDigest',receipt.nonce_digest,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $job$;
ALTER FUNCTION security.learning_original_job_record(security.learning_callback_sources) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.learning_original_job_record(security.learning_callback_sources) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_original_job_record(security.learning_callback_sources)
 TO nessie_auth_broker_owner,nessie_scope_verifier;

CREATE FUNCTION security.learning_original_callback_record(source security.learning_callback_sources) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $original$
DECLARE binding jsonb; result jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||source.organization_id||':'||source.team_id,2300));
 PERFORM 1 FROM public.users WHERE id=source.user_id FOR SHARE;
 IF source.grant_id IS NULL OR source.expires_at<=clock_timestamp() OR source.original_expires_at<=clock_timestamp()
  OR NOT EXISTS(SELECT 1 FROM public.learning_source_grants g WHERE g.id=source.grant_id AND g.isolation_state='active'
   AND g.organization_id=source.organization_id AND g.team_id=source.team_id AND g.user_id=source.user_id
   AND g.agent_id=source.agent_id AND g.original_authority_kind=source.authority_kind
   AND g.original_authority_ref=source.authority_ref AND g.original_authority_fence=source.authority_fence
   AND g.original_subject_version=source.subject_version AND g.original_expires_at=source.original_expires_at
   AND g.expires_at>=source.expires_at) THEN RETURN NULL; END IF;
 IF source.authority_kind='job_claim' THEN result:=security.learning_original_job_record(source);
 ELSE
  PERFORM 1 FROM public.auth_sessions WHERE id=source.authority_ref AND user_id=source.user_id FOR SHARE;
  binding:=security.auth_recipient_session_binding(source.authority_ref,source.authority_fence::bigint,
   source.organization_id,source.team_id,source.user_id);
  IF binding IS NULL OR binding->>'subject_version' IS DISTINCT FROM source.subject_version::text
   OR binding->>'uoa_subject' IS DISTINCT FROM source.uoa_subject
   OR binding->>'uoa_token_version' IS DISTINCT FROM source.uoa_token_version::text
   OR binding->>'external_org_id' IS DISTINCT FROM source.external_org_id
   OR binding->>'external_team_id' IS DISTINCT FROM source.external_team_id THEN RETURN NULL; END IF;
  result:=jsonb_build_object('organizationId',source.organization_id,'teamId',source.team_id,'principalKind','user',
   'principalId',source.user_id,'subjectVersion',source.subject_version::text,'authorityKind','human_session',
   'authorityRef',source.authority_ref,'authorityFence',source.authority_fence,'evidenceDigest',binding->>'evidence_digest',
   'externalOrganizationId',source.external_org_id,'externalTeamId',source.external_team_id,
   'uoaSubject',source.uoa_subject,'uoaTokenVersion',source.uoa_token_version,
   'localOrganizationRole',NULL,'localTeamRole',NULL,'sourceMode','interactive',
   'expiresAt',floor(extract(epoch FROM LEAST(source.expires_at,(binding->>'expires_at')::timestamptz))*1000)::bigint);
 END IF;
 IF result IS NULL OR source.expires_at<=clock_timestamp()
  OR to_timestamp((result->>'expiresAt')::numeric/1000)<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN result;
END $original$;
ALTER FUNCTION security.learning_original_callback_record(security.learning_callback_sources) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.learning_original_callback_record(security.learning_callback_sources) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_original_callback_record(security.learning_callback_sources) TO nessie_auth_broker_owner;

GRANT SELECT(id,binding,request,isolation_state,organization_id,team_id,user_id,agent_id,original_authority_kind,
 original_authority_ref,original_authority_fence,original_subject_version,original_expires_at,expires_at)
 ON public.learning_source_grants TO nessie_auth_broker_owner;
CREATE POLICY original_learning_grant_capture ON public.learning_source_grants FOR SELECT TO nessie_auth_broker_owner USING(
 isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
 AND team_id::text=security.verified_scope()->>'teamId' AND user_id::text=security.verified_scope()->>'principalId'
 AND original_authority_kind=security.verified_scope()->>'authorityKind'
 AND original_authority_ref::text=security.verified_scope()->>'authorityRef'
 AND original_authority_fence=security.verified_scope()->>'authorityFence');

CREATE FUNCTION security.capture_original_learning_callback(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb:=security.require_team_scope(); g record; source security.learning_callback_sources; identity jsonb;
BEGIN
 IF input-ARRAY['grantId','canonicalBinding']<>'{}'::jsonb OR NOT input ?& ARRAY['grantId','canonicalBinding']
  OR jsonb_typeof(input->'canonicalBinding') IS DISTINCT FROM 'string'
  OR octet_length(input->>'canonicalBinding')>16384 OR s->>'principalKind'<>'user'
  OR s->>'authorityKind' NOT IN ('human_session','job_claim') THEN
  RAISE EXCEPTION 'Original learning capture refused' USING ERRCODE='42501'; END IF;
 SELECT id,binding,request,organization_id,team_id,user_id,agent_id,original_authority_kind,
  original_authority_ref,original_authority_fence,original_subject_version,original_expires_at,expires_at
  INTO g FROM public.learning_source_grants WHERE id=(input->>'grantId')::uuid;
 IF g.id IS NULL OR g.binding IS DISTINCT FROM (input->>'canonicalBinding')::jsonb THEN
  RAISE EXCEPTION 'Original learning binding refused' USING ERRCODE='42501'; END IF;
 source:=jsonb_populate_record(NULL::security.learning_callback_sources,jsonb_build_object(
  'grant_id',g.id,'organization_id',g.organization_id,'team_id',g.team_id,'user_id',g.user_id,
  'subject_version',g.original_subject_version,'authority_kind',g.original_authority_kind,
  'authority_ref',g.original_authority_ref,'authority_fence',g.original_authority_fence,
  'original_expires_at',g.original_expires_at,'external_org_id',s->>'externalOrganizationId',
  'external_team_id',s->>'externalTeamId','uoa_subject',g.binding->>'subject','uoa_token_version',g.binding->'tokenVersion',
  'agent_id',g.agent_id,'destination_id',g.binding->>'destinationId','endpoint',g.request->>'endpoint',
  'operation',g.binding->>'operation','outbound_hash',g.binding->>'bodyHash',
  'binding_hash',encode(public.digest(input->>'canonicalBinding','sha256'),'hex'),
  'expires_at',LEAST(g.expires_at,g.original_expires_at,clock_timestamp()+interval '30 seconds')));
 identity:=security.learning_original_callback_record(source);
 IF identity IS NULL OR source.operation NOT IN ('memory.read','memory.write')
  OR source.endpoint IS NULL OR source.destination_id IS NULL THEN
  RAISE EXCEPTION 'Original learning source refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.learning_callback_sources SELECT
  source.grant_id,gen_random_uuid(),source.organization_id,source.team_id,source.user_id,source.subject_version,
  source.authority_kind,source.authority_ref,source.authority_fence,source.original_expires_at,
  source.external_org_id,source.external_team_id,source.uoa_subject,source.uoa_token_version,
  source.agent_id,source.destination_id,source.endpoint,source.operation,source.outbound_hash,source.binding_hash,
  100,clock_timestamp(),source.expires_at,NULL;
 RETURN true;
END $capture$;
ALTER FUNCTION security.capture_original_learning_callback(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.capture_original_learning_callback(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_original_learning_callback(jsonb) TO nessie_runtime;

-- Callback replay and budget are private service metadata, never runtime ORM writes.
ALTER TABLE public.learning_authority_requests ADD COLUMN grant_id uuid,
 ADD COLUMN grant_epoch uuid, ADD COLUMN callback_hash text, ADD COLUMN binding_hash text,
 ADD COLUMN subject text, ADD COLUMN confirmed_until timestamptz;
ALTER TABLE public.learning_authority_requests ADD CONSTRAINT learning_callback_original_epoch
 FOREIGN KEY(grant_id,grant_epoch) REFERENCES security.learning_callback_sources(grant_id,grant_epoch);
ALTER TABLE public.learning_authority_requests ADD CONSTRAINT learning_callback_proof_floor CHECK(
 grant_id IS NULL AND grant_epoch IS NULL AND callback_hash IS NULL AND binding_hash IS NULL AND subject IS NULL
 OR grant_id IS NOT NULL AND grant_epoch IS NOT NULL AND callback_hash~'^[0-9a-f]{64}$'
 AND binding_hash~'^[0-9a-f]{64}$' AND callback_hash IS NOT NULL AND binding_hash IS NOT NULL AND subject IS NOT NULL);

CREATE FUNCTION security.learning_callback_request(input jsonb,operation text) RETURNS security.learning_callback_sources
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $request$
DECLARE c jsonb:=security.require_control(input,operation,'nessie_auth_control'); source security.learning_callback_sources;
BEGIN
 IF input-ARRAY['_controlAssertion','grantId','bindingHash','subject','requestHash','jti','expiresAt']<>'{}'::jsonb
  OR NOT input ?& ARRAY['grantId','bindingHash','subject','requestHash','jti','expiresAt']
  OR c->>'kind'<>'remember_source_request' OR c->>'issuerId'<>'nessie.remember.source-request.v1'
  OR c->>'authorityRef' IS DISTINCT FROM input->>'grantId' OR c->>'authorityFence' IS DISTINCT FROM input->>'jti'
  OR c->>'evidenceDigest' IS DISTINCT FROM input->>'requestHash'
  OR (input->>'expiresAt')::bigint<>(c->>'expiresAt')::bigint
  OR length(input->>'subject') NOT BETWEEN 1 AND 200 OR length(input->>'jti') NOT BETWEEN 1 AND 200
  OR input->>'bindingHash' !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Original learning service proof refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM security.learning_callback_sources WHERE grant_id=(input->>'grantId')::uuid FOR UPDATE;
 IF source.grant_id IS NULL OR source.binding_hash IS DISTINCT FROM input->>'bindingHash'
  OR source.uoa_subject IS DISTINCT FROM input->>'subject'
  OR to_timestamp((input->>'expiresAt')::numeric/1000)<=clock_timestamp()
  OR security.learning_original_callback_record(source) IS NULL THEN
  RAISE EXCEPTION 'Original learning continuation refused' USING ERRCODE='42501'; END IF;
 RETURN source;
END $request$;
ALTER FUNCTION security.learning_callback_request(jsonb,text) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.learning_callback_request(jsonb,text) FROM PUBLIC;

CREATE FUNCTION security.auth_begin_learning_callback(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $begin$
DECLARE source security.learning_callback_sources; original jsonb;
BEGIN
 source:=security.learning_callback_request(input,'auth_begin_learning_callback');
 IF source.checks_remaining<=0 THEN RAISE EXCEPTION 'Original learning budget exhausted' USING ERRCODE='42501'; END IF;
 INSERT INTO public.learning_authority_requests(jti,expires_at,grant_id,grant_epoch,callback_hash,binding_hash,subject)
 VALUES(input->>'jti',LEAST(source.expires_at,to_timestamp((input->>'expiresAt')::numeric/1000)),
  source.grant_id,source.grant_epoch,input->>'requestHash',source.binding_hash,source.uoa_subject);
 UPDATE security.learning_callback_sources SET checks_remaining=checks_remaining-1,last_checked_at=clock_timestamp()
 WHERE grant_id=source.grant_id AND grant_epoch=source.grant_epoch;
 original:=security.learning_original_callback_record(source);
 IF original IS NULL THEN RAISE EXCEPTION 'Original learning source expired' USING ERRCODE='42501'; END IF;
 RETURN original||jsonb_build_object('expiresAt',LEAST((original->>'expiresAt')::bigint,(input->>'expiresAt')::bigint));
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Original learning replay refused' USING ERRCODE='42501';
END $begin$;

CREATE FUNCTION security.auth_inspect_learning_callback(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE source security.learning_callback_sources; original jsonb; replay public.learning_authority_requests;
BEGIN
 source:=security.learning_callback_request(input,'auth_inspect_learning_callback');
 SELECT * INTO replay FROM public.learning_authority_requests WHERE jti=input->>'jti' AND grant_id=source.grant_id
  AND grant_epoch=source.grant_epoch AND callback_hash=input->>'requestHash' AND binding_hash=source.binding_hash
  AND subject=source.uoa_subject AND expires_at>clock_timestamp() FOR SHARE;
 IF replay.jti IS NULL THEN RAISE EXCEPTION 'Original learning replay binding refused' USING ERRCODE='42501'; END IF;
 original:=security.learning_original_callback_record(source);
 RETURN original||jsonb_build_object('expiresAt',LEAST((original->>'expiresAt')::bigint,
  floor(extract(epoch FROM replay.expires_at)*1000)::bigint));
END $inspect$;

CREATE FUNCTION security.auth_confirm_learning_callback(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $confirm$
DECLARE c jsonb:=security.require_control(input,'auth_confirm_learning_callback','nessie_auth_control');
 source security.learning_callback_sources; original jsonb; replay public.learning_authority_requests;
BEGIN
 IF input-ARRAY['_controlAssertion','grantId','jti','requestHash']<>'{}'::jsonb
  OR NOT input ?& ARRAY['grantId','jti','requestHash'] THEN
  RAISE EXCEPTION 'Original learning confirmation refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM security.learning_callback_sources WHERE grant_id=(input->>'grantId')::uuid FOR UPDATE;
 original:=security.learning_original_callback_record(source);
 IF original IS NULL OR c->>'kind' IS DISTINCT FROM (CASE source.authority_kind
   WHEN 'human_session' THEN 'interactive_session' WHEN 'job_claim' THEN 'job_receipt' END)
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['organizationId','teamId','principalId','subjectVersion','authorityRef',
   'authorityFence','externalOrganizationId','externalTeamId','uoaSubject','evidenceDigest']) k
   WHERE c->>k IS DISTINCT FROM original->>k)
  OR c->>'uoaTokenVersion' IS DISTINCT FROM original->>'uoaTokenVersion'
  OR (c->>'expiresAt')::bigint>(original->>'expiresAt')::bigint THEN
  RAISE EXCEPTION 'Original learning live confirmation refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO replay FROM public.learning_authority_requests WHERE jti=input->>'jti' AND grant_id=source.grant_id
  AND grant_epoch=source.grant_epoch AND callback_hash=input->>'requestHash' AND expires_at>clock_timestamp() FOR UPDATE;
 IF replay.jti IS NULL THEN RAISE EXCEPTION 'Original learning confirmation binding refused' USING ERRCODE='42501'; END IF;
 UPDATE public.learning_authority_requests SET confirmed_until=LEAST(replay.expires_at,
  to_timestamp((c->>'expiresAt')::numeric/1000)) WHERE jti=replay.jti;
 RETURN true;
END $confirm$;

DO $fixed$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['auth_begin_learning_callback','auth_inspect_learning_callback','auth_confirm_learning_callback'] LOOP
  EXECUTE format('ALTER FUNCTION security.%I(jsonb) OWNER TO nessie_auth_broker_owner',name);
  EXECUTE format('REVOKE ALL ON FUNCTION security.%I(jsonb) FROM PUBLIC',name);
  EXECUTE format('GRANT EXECUTE ON FUNCTION security.%I(jsonb) TO nessie_auth_control',name);
 END LOOP;
END $fixed$;

-- Run after lock waits and again at commit; a queued trigger cannot extend original expiry.
CREATE FUNCTION security.recheck_learning_callback_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE source security.learning_callback_sources; c jsonb; s jsonb;
BEGIN
 SELECT * INTO source FROM security.learning_callback_sources WHERE grant_id=NEW.grant_id;
 IF security.learning_original_callback_record(source) IS NULL THEN
  RAISE EXCEPTION 'Original learning source expired before commit' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_SCHEMA='public' THEN
  c:=security.current_control();
  IF c IS NULL OR to_timestamp((c->>'expiresAt')::numeric/1000)<=clock_timestamp()
   OR NEW.expires_at<=clock_timestamp() OR NEW.grant_epoch IS DISTINCT FROM source.grant_epoch THEN
   RAISE EXCEPTION 'Original learning proof expired before commit' USING ERRCODE='42501'; END IF;
 ELSIF TG_OP='INSERT' THEN
  s:=security.require_team_scope();
  IF s->>'authorityRef' IS DISTINCT FROM source.authority_ref::text
   OR s->>'authorityFence' IS DISTINCT FROM source.authority_fence
   OR to_timestamp((s->>'expiresAt')::numeric/1000)<=clock_timestamp() THEN
   RAISE EXCEPTION 'Original learning capture expired before commit' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_learning_callback_commit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.recheck_learning_callback_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_learning_capture_commit AFTER INSERT OR UPDATE ON security.learning_callback_sources
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_callback_commit();
CREATE CONSTRAINT TRIGGER original_learning_replay_commit AFTER INSERT OR UPDATE ON public.learning_authority_requests
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_callback_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('learning_lock_original_issuer','learning_original_job_record','learning_original_callback_record','capture_original_learning_callback','learning_callback_request','auth_begin_learning_callback','auth_inspect_learning_callback','auth_confirm_learning_callback','recheck_learning_callback_commit');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('control_frame') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['learning_callback_sources','source_authority_grants']);
SELECT security.record_table_contracts('public',ARRAY['learning_source_grants','learning_authority_requests','auth_sessions','users','agent_access_credentials','voice_device_credentials','voice_installations']);
SELECT security.record_table_contracts('public',ARRAY['agent_reminders','agent_ticket_work','agent_todos','agent_triggers','board_source_connections','board_sources','comms_connections','comms_endpoints','comms_meta_page_connections','dashboard_data_sources','executor_standing_policies','gmail_draft_actions','mailbox_send_actions','outcome_jobs','product_integration_runs','product_team_enablements','task_sets','workflow_installations']);
