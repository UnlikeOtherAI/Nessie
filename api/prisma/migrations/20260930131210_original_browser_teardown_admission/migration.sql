-- Closed scalar metadata is available only to fixed private browser commands.
GRANT SELECT(id,organization_id,team_id,isolation_state,status,expires_at,wait_run_id,run_id,agent_id,thread_id,
 temporary_login_grant_id,maintenance_metadata_captured) ON public.agent_cards TO nessie_dispatch_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,user_id,agent_id,run_id,thread_id,session_id,status)
 ON public.browser_personal_access_grants TO nessie_dispatch_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,thread_id,status,executor_token,principal_user_id)
 ON public.runs TO nessie_dispatch_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,connection_id,agent_id,thread_id,run_id,requested_by_user_id,
 browserbase_session_id,status,agent_browser_id,interaction_transport,ended_at)
 ON public.cloud_browser_sessions TO nessie_dispatch_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,scope,user_id,project_id,api_key_ref,status)
 ON public.cloud_browser_connections TO nessie_dispatch_broker_owner;
GRANT SELECT(ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id,
 credential_mint_id,credential_epoch) ON public.mcp_oauth_secret TO nessie_dispatch_broker_owner;
GRANT SELECT(ref,mint_id,organization_id,team_id,owner_user_id) ON security.mcp_credential_origins TO nessie_dispatch_broker_owner;
CREATE POLICY original_browser_mint_metadata ON security.mcp_credential_origins FOR SELECT TO nessie_dispatch_broker_owner USING(true);
GRANT UPDATE(id) ON public.cloud_browser_connections TO nessie_dispatch_broker_owner;
GRANT UPDATE(ref) ON public.mcp_oauth_secret TO nessie_dispatch_broker_owner;
CREATE POLICY original_browser_connection_metadata ON public.cloud_browser_connections FOR SELECT
 TO nessie_dispatch_broker_owner USING(isolation_state='active');
CREATE POLICY original_browser_secret_metadata ON public.mcp_oauth_secret FOR SELECT
 TO nessie_dispatch_broker_owner USING(isolation_state='active');
CREATE POLICY original_browser_connection_lock ON public.cloud_browser_connections FOR UPDATE
 TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(false);
CREATE POLICY original_browser_secret_lock ON public.mcp_oauth_secret FOR UPDATE
 TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(false);

CREATE FUNCTION security.browser_teardown_metadata_matches(intent security.browser_teardown_intents)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $pins$
DECLARE origin security.browser_grant_origins; matched uuid;
BEGIN
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 SELECT c.id INTO matched FROM public.agent_cards c
  JOIN public.browser_personal_access_grants g ON g.id=c.temporary_login_grant_id
  JOIN public.runs r ON r.id=c.wait_run_id JOIN public.cloud_browser_sessions s ON s.id=g.session_id
  JOIN public.cloud_browser_connections b ON b.id=s.connection_id
  JOIN public.mcp_oauth_secret k ON k.ref=b.api_key_ref
  JOIN security.mcp_credential_origins m ON m.ref=k.ref AND m.mint_id=k.credential_mint_id
 WHERE c.id=intent.card_id AND c.run_id=intent.run_id AND c.wait_run_id=intent.run_id
  AND c.agent_id=intent.agent_id AND c.thread_id=intent.thread_id AND c.maintenance_metadata_captured
  AND g.id=intent.grant_id AND g.run_id=intent.run_id AND g.agent_id=intent.agent_id
  AND g.thread_id=intent.thread_id AND g.user_id=origin.user_id AND g.session_id=intent.browser_session_id
  AND r.agent_id=intent.agent_id AND r.thread_id=intent.thread_id
  AND (r.principal_user_id IS NULL OR r.principal_user_id=origin.user_id) AND r.executor_token IS NULL
  AND s.id=intent.browser_session_id AND s.connection_id=intent.connection_id AND s.agent_id=intent.agent_id
  AND s.thread_id=intent.thread_id AND s.requested_by_user_id=origin.user_id AND s.agent_browser_id IS NULL
  AND s.run_id IS NOT DISTINCT FROM intent.original_session_run_id AND s.interaction_transport='mediated'
  AND s.browserbase_session_id=intent.provider_session_id
  AND ((intent.phase<>'completed' AND s.ended_at IS NULL)
   OR (intent.phase='completed' AND s.ended_at=intent.completed_at))
  AND b.id=intent.connection_id AND b.scope='user' AND b.user_id=origin.user_id AND b.status='active'
  AND b.project_id IS NOT DISTINCT FROM intent.provider_project_id AND b.api_key_ref=intent.credential_ref
  AND k.credential_mint_id=intent.credential_mint_id AND k.credential_epoch=intent.credential_epoch
  AND k.owner_user_id=origin.user_id AND k.credential_audience='private' AND k.credential_placement_id IS NULL
  AND m.organization_id=intent.organization_id AND m.team_id=intent.team_id AND m.owner_user_id=origin.user_id
  AND c.organization_id=intent.organization_id AND c.team_id=intent.team_id AND c.isolation_state='active'
  AND g.organization_id=intent.organization_id AND g.team_id=intent.team_id AND g.isolation_state='active'
  AND r.organization_id=intent.organization_id AND r.team_id=intent.team_id AND r.isolation_state='active'
  AND s.organization_id=intent.organization_id AND s.team_id=intent.team_id AND s.isolation_state='active'
  AND b.organization_id=intent.organization_id AND b.team_id=intent.team_id AND b.isolation_state='active'
  AND k.organization_id=intent.organization_id AND k.team_id=intent.team_id AND k.isolation_state='active'
  AND ((intent.phase='prepared' AND c.status IN ('open','expired') AND c.expires_at<=clock_timestamp()
    AND g.status IN ('pending','active') AND r.status='waiting_input' AND s.status IN ('allocating','active'))
   OR (intent.phase='reduced' AND c.status='expired' AND g.status='expired' AND r.status='cancelled' AND s.status='releasing')
   OR (intent.phase='completed' AND c.status='expired' AND g.status='expired' AND r.status='cancelled' AND s.status='released'))
 FOR SHARE OF c,g,r,s,b,k;
 RETURN matched IS NOT NULL AND intent.expires_at>clock_timestamp()
  AND security.browser_original_parent_digest(origin) IS NOT DISTINCT FROM origin.ancestry_digest;
END $pins$;
ALTER FUNCTION security.browser_teardown_metadata_matches(security.browser_teardown_intents) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.browser_teardown_metadata_matches(security.browser_teardown_intents) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.browser_teardown_metadata_matches(security.browser_teardown_intents) TO nessie_auth_broker_owner;

CREATE FUNCTION security.browser_teardown_bound_intent(input jsonb) RETURNS security.browser_teardown_intents
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $intent$
DECLARE intent security.browser_teardown_intents; receipt security.sweep_claim_receipts;
 boot security.worker_boot_receipts; candidate jsonb; c jsonb:=security.current_control();
BEGIN
 SELECT * INTO intent FROM security.browser_teardown_intents WHERE id=(input->>'intentId')::uuid
  AND fence=input->>'intentFence' AND phase<>'completed';
 IF intent.id IS NULL OR input->>'kind'<>'sweep' THEN RAISE EXCEPTION 'Original browser intent refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||intent.organization_id||':'||intent.team_id,2300));
 SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
 WHERE b.id=intent.worker_boot_id AND b.id=(input->>'workerBootId')::uuid AND b.generation=intent.worker_boot_generation
  AND b.boot_digest=encode(public.digest(input->>'workerBootToken','sha256'),'hex') AND b.revoked_at IS NULL FOR SHARE OF b;
 SELECT * INTO receipt FROM security.sweep_claim_receipts WHERE id=intent.receipt_id AND id=(input->>'receiptId')::uuid
  AND fence=intent.receipt_fence AND fence=input->>'fence' AND worker_boot_id=boot.id
  AND nonce_digest=intent.receipt_nonce_digest AND nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
  AND organization_id=intent.organization_id AND team_id=intent.team_id AND kind='api_agent_card_expiry'
  AND source_variant='temporary_login' AND target_key=intent.card_id::text AND target_revision=intent.target_revision
  AND principal_kind='service' AND source_authority_kind='mechanical_target' AND settled_at IS NULL AND NOT effect_terminal
 FOR UPDATE;
 SELECT * INTO intent FROM security.browser_teardown_intents WHERE id=intent.id AND fence=input->>'intentFence' FOR UPDATE;
 IF receipt.id IS NULL OR boot.id IS NULL OR intent.phase='completed' OR intent.expires_at<=clock_timestamp()
  OR boot.expires_at<=clock_timestamp() OR receipt.lease_expires_at<=clock_timestamp()
  OR receipt.admission_digest IS DISTINCT FROM receipt.nonce_digest OR c IS NULL
  OR ((c->>'operation') NOT IN ('auth_admit_original_browser_teardown',
    'dispatch_confirm_original_browser_teardown_admission')
   AND (receipt.admission_expires_at IS NULL OR receipt.admission_expires_at<=clock_timestamp()))
  OR (c->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR NOT EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=receipt.source_authority_ref
   AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
  OR NOT security.source_authority_active(receipt.source_authority_ref,receipt.source_authority_fence,
   receipt.organization_id,receipt.team_id,receipt.principal_kind,receipt.principal_id,receipt.subject_version::text) THEN
  RAISE EXCEPTION 'Original browser sweep expired' USING ERRCODE='42501'; END IF;
 IF intent.phase='prepared' THEN
  candidate:=security.dispatch_candidate_current(receipt.kind,receipt.source_variant,receipt.target_key);
  IF candidate IS NULL OR candidate->>'revision' IS DISTINCT FROM receipt.target_revision THEN
   RAISE EXCEPTION 'Original browser target changed' USING ERRCODE='42501'; END IF;
 END IF;
 IF NOT security.browser_teardown_metadata_matches(intent) THEN
  RAISE EXCEPTION 'Original browser provider pins changed' USING ERRCODE='42501'; END IF;
 RETURN intent;
END $intent$;
ALTER FUNCTION security.browser_teardown_bound_intent(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.browser_teardown_bound_intent(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.browser_teardown_bound_intent(jsonb) TO nessie_auth_broker_owner;

CREATE FUNCTION security.dispatch_prepare_original_browser_teardown(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $prepare$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_prepare_original_browser_teardown','api_agent_card_expiry'); origin security.browser_grant_origins;
 intent security.browser_teardown_intents; pins record; original jsonb; boot security.worker_boot_receipts;
BEGIN
 IF receipt.source_variant<>'temporary_login' THEN RAISE EXCEPTION 'Temporary browser sweep required' USING ERRCODE='42501'; END IF;
 SELECT c.id AS card_id,c.run_id,c.agent_id,c.thread_id,g.id AS grant_id,g.session_id,
  s.connection_id,s.browserbase_session_id,s.run_id AS session_run_id,b.project_id,b.api_key_ref,
  k.credential_mint_id,k.credential_epoch INTO pins FROM public.agent_cards c
  JOIN public.browser_personal_access_grants g ON g.id=c.temporary_login_grant_id
  JOIN public.cloud_browser_sessions s ON s.id=g.session_id JOIN public.cloud_browser_connections b ON b.id=s.connection_id
  JOIN public.mcp_oauth_secret k ON k.ref=b.api_key_ref
 WHERE c.id=receipt.target_key::uuid AND c.organization_id=receipt.organization_id AND c.team_id=receipt.team_id
  AND c.wait_run_id=c.run_id AND c.maintenance_metadata_captured AND c.isolation_state='active'
  AND s.browserbase_session_id IS NOT NULL AND s.browserbase_session_id<>'';
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=pins.grant_id
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND run_id=pins.run_id
  AND agent_id=pins.agent_id AND thread_id=pins.thread_id;
 IF origin.grant_id IS NULL OR (pins.session_run_id IS NOT NULL AND pins.session_run_id<>origin.run_id) THEN
  RAISE EXCEPTION 'Original browser grant lineage refused' USING ERRCODE='42501'; END IF;
 original:=security.browser_original_human_record(origin);
 IF original IS NULL THEN RAISE EXCEPTION 'Original browser human retired' USING ERRCODE='42501'; END IF;
 SELECT * INTO boot FROM security.worker_boot_receipts WHERE id=receipt.worker_boot_id;
 SELECT * INTO intent FROM security.browser_teardown_intents WHERE receipt_id=receipt.id;
 IF intent.id IS NULL THEN
  INSERT INTO security.browser_teardown_intents(grant_id,receipt_id,receipt_fence,receipt_nonce_digest,target_revision,
   worker_boot_id,worker_boot_generation,organization_id,team_id,card_id,run_id,agent_id,thread_id,browser_session_id,
   connection_id,provider_session_id,provider_project_id,credential_ref,credential_mint_id,credential_epoch,
   original_session_run_id,expires_at,effect_backend,effect_xid)
  VALUES(origin.grant_id,receipt.id,receipt.fence,receipt.nonce_digest,receipt.target_revision,boot.id,boot.generation,
   receipt.organization_id,receipt.team_id,pins.card_id,pins.run_id,pins.agent_id,pins.thread_id,pins.session_id,
   pins.connection_id,pins.browserbase_session_id,pins.project_id,pins.api_key_ref,pins.credential_mint_id,pins.credential_epoch,
   pins.session_run_id,LEAST(receipt.lease_expires_at,boot.expires_at,to_timestamp((original->>'expiresAt')::numeric/1000)),
   pg_backend_pid(),pg_current_xact_id())
  RETURNING * INTO intent;
 END IF;
 IF NOT security.browser_teardown_metadata_matches(intent)
  OR security.browser_original_human_record(origin) IS NULL OR security.dispatch_maintenance_receipt() IS NULL THEN
  RAISE EXCEPTION 'Original browser preparation expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('intentId',intent.id,'intentFence',intent.fence);
END $prepare$;

-- Closed structural validation has no row/source projection or mutation.
GRANT EXECUTE ON FUNCTION security.dispatch_exact_input(jsonb,text[]) TO nessie_auth_broker_owner;
CREATE FUNCTION security.auth_admit_original_browser_teardown(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $admit$
DECLARE c jsonb:=security.require_control(input,'auth_admit_original_browser_teardown','nessie_auth_control');
 intent security.browser_teardown_intents; origin security.browser_grant_origins; original jsonb;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['intentId','intentFence','kind','receiptId','fence','nonce',
  'workerBootId','workerBootToken']);
 IF c->>'kind'<>'credential_bearer' OR c->>'issuerId'<>'nessie.browser.teardown.v1'
  OR c->>'evidenceDigest'<>encode(public.digest(input->>'intentFence','sha256'),'hex') THEN
  RAISE EXCEPTION 'Original browser admission proof refused' USING ERRCODE='42501'; END IF;
 intent:=security.browser_teardown_bound_intent(input);
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 original:=security.browser_original_human_record(origin);
 IF original IS NULL THEN RAISE EXCEPTION 'Original browser human expired' USING ERRCODE='42501'; END IF;
 RETURN original||jsonb_build_object('expiresAt',LEAST((original->>'expiresAt')::bigint,
  floor(extract(epoch FROM intent.expires_at)*1000)::bigint,(c->>'expiresAt')::bigint));
END $admit$;

CREATE FUNCTION security.dispatch_confirm_original_browser_teardown_admission(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $confirm$
DECLARE c jsonb:=security.require_control(input,'dispatch_confirm_original_browser_teardown_admission','nessie_dispatch_control');
 intent security.browser_teardown_intents; origin security.browser_grant_origins; original jsonb;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['intentId','intentFence','kind','receiptId','fence','nonce',
  'workerBootId','workerBootToken']);
 intent:=security.browser_teardown_bound_intent(input);
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 original:=security.browser_original_human_record(origin);
 IF original IS NULL OR c->>'kind'<>'interactive_session'
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['organizationId','teamId','principalId','subjectVersion','authorityRef',
   'authorityFence','externalOrganizationId','externalTeamId','uoaSubject','uoaTokenVersion','evidenceDigest']) k
   WHERE c->>k IS DISTINCT FROM original->>k)
  OR (c->>'expiresAt')::bigint>(original->>'expiresAt')::bigint THEN
  RAISE EXCEPTION 'Original browser independent human confirmation refused' USING ERRCODE='42501'; END IF;
 UPDATE security.browser_teardown_intents SET confirmed_until=LEAST(intent.expires_at,
  to_timestamp((c->>'expiresAt')::numeric/1000)),effect_backend=pg_backend_pid(),effect_xid=pg_current_xact_id()
  WHERE id=intent.id;
 UPDATE security.sweep_claim_receipts SET admission_digest=nonce_digest,admission_expires_at=LEAST(intent.expires_at,
  to_timestamp((c->>'expiresAt')::numeric/1000),clock_timestamp()+interval '30 seconds') WHERE id=intent.receipt_id;
 RETURN true;
END $confirm$;

ALTER FUNCTION security.dispatch_prepare_original_browser_teardown(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_prepare_original_browser_teardown(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_prepare_original_browser_teardown(jsonb) TO nessie_dispatch_control;

ALTER FUNCTION security.auth_admit_original_browser_teardown(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_admit_original_browser_teardown(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_admit_original_browser_teardown(jsonb) TO nessie_auth_control;

ALTER FUNCTION security.dispatch_confirm_original_browser_teardown_admission(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_confirm_original_browser_teardown_admission(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_confirm_original_browser_teardown_admission(jsonb) TO nessie_dispatch_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('browser_teardown_metadata_matches','browser_teardown_bound_intent','dispatch_prepare_original_browser_teardown','auth_admit_original_browser_teardown','dispatch_confirm_original_browser_teardown_admission');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_exact_input') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['browser_teardown_intents','mcp_credential_origins']);
SELECT security.record_table_contracts('public',ARRAY['agent_cards','browser_personal_access_grants','runs','cloud_browser_sessions','cloud_browser_connections','mcp_oauth_secret']);
