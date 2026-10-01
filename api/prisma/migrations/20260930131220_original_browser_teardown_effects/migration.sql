-- Original receipt lifetime continues only through the same frozen intent.
CREATE FUNCTION security.browser_teardown_receipt_live(intent security.browser_teardown_intents)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $live$
 SELECT intent.id IS NOT NULL AND intent.expires_at>clock_timestamp() AND EXISTS(
  SELECT 1 FROM security.sweep_claim_receipts r JOIN security.worker_boot_receipts b ON b.id=r.worker_boot_id
   JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
   JOIN security.source_authority_grants g ON g.id=r.source_authority_ref
  WHERE r.id=intent.receipt_id AND r.fence=intent.receipt_fence AND r.nonce_digest=intent.receipt_nonce_digest
   AND r.worker_boot_id=intent.worker_boot_id AND b.generation=intent.worker_boot_generation
   AND r.organization_id=intent.organization_id AND r.team_id=intent.team_id AND r.target_key=intent.card_id::text
   AND r.target_revision=intent.target_revision AND r.kind='api_agent_card_expiry' AND r.source_variant='temporary_login'
   AND r.principal_kind='service' AND r.source_authority_kind='mechanical_target' AND b.revoked_at IS NULL
   AND b.expires_at>clock_timestamp() AND r.lease_expires_at>clock_timestamp()
   AND r.admission_expires_at>clock_timestamp() AND r.admission_digest=r.nonce_digest
   AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
   AND security.source_authority_active(g.id,g.grant_fence,r.organization_id,r.team_id,
    r.principal_kind,r.principal_id,r.subject_version::text)
   AND ((intent.phase<>'completed' AND r.settled_at IS NULL AND NOT r.effect_terminal)
    OR (intent.phase='completed' AND r.settled_at=intent.completed_at AND r.effect_terminal
      AND r.effect_backend_pid=pg_backend_pid() AND r.effect_full_xid=pg_current_xact_id()::text
      AND intent.effect_backend=pg_backend_pid() AND intent.effect_xid=pg_current_xact_id())))
$live$;
ALTER FUNCTION security.browser_teardown_receipt_live(security.browser_teardown_intents) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.browser_teardown_receipt_live(security.browser_teardown_intents) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.browser_teardown_receipt_live(security.browser_teardown_intents)
 TO nessie_reference_guard_owner,nessie_auth_broker_owner;
GRANT EXECUTE ON FUNCTION security.browser_teardown_metadata_matches(security.browser_teardown_intents)
 TO nessie_reference_guard_owner;

CREATE FUNCTION security.read_original_browser_teardown_target(intent_id uuid,intent_fence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $target$
DECLARE s jsonb:=security.require_team_scope(); intent security.browser_teardown_intents;
 origin security.browser_grant_origins; human jsonb;
BEGIN
 SELECT * INTO intent FROM security.browser_teardown_intents WHERE id=intent_id AND fence=intent_fence AND phase='prepared';
 IF intent.id IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original human browser target required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||intent.organization_id||':'||intent.team_id,2300));
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 human:=security.browser_original_human_record(origin);
 IF human IS NULL OR EXISTS(SELECT 1 FROM unnest(ARRAY['organizationId','teamId','principalId','subjectVersion',
  'authorityRef','authorityFence','externalOrganizationId','externalTeamId']) k WHERE s->>k IS DISTINCT FROM human->>k)
  OR NOT security.browser_teardown_receipt_live(intent) OR NOT security.browser_teardown_metadata_matches(intent)
  OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original browser target source expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('browserSessionId',intent.browser_session_id,'connectionId',intent.connection_id,
  'credentialRef',intent.credential_ref,'credentialMintId',intent.credential_mint_id,'credentialEpoch',intent.credential_epoch,
  'providerSessionId',intent.provider_session_id,'providerProjectId',intent.provider_project_id);
END $target$;
ALTER FUNCTION security.read_original_browser_teardown_target(uuid,text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.read_original_browser_teardown_target(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.read_original_browser_teardown_target(uuid,text) TO nessie_runtime;

CREATE FUNCTION security.browser_teardown_effect_begin(input jsonb,operation text,completion boolean DEFAULT false)
RETURNS security.browser_teardown_intents LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $begin$
DECLARE c jsonb:=security.require_control(input,operation,'nessie_dispatch_control');
 intent security.browser_teardown_intents; receipt security.sweep_claim_receipts; origin security.browser_grant_origins;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['intentId','intentFence','kind','receiptId','fence','nonce',
  'workerBootId','workerBootToken']||CASE WHEN completion THEN ARRAY['outcome'] ELSE ARRAY[]::text[] END);
 IF completion AND (input->>'outcome' IS NULL OR input->>'outcome' NOT IN ('stopped','deferred')) THEN
  RAISE EXCEPTION 'Closed original browser outcome required' USING ERRCODE='42501'; END IF;
 intent:=security.browser_teardown_bound_intent(input);
 SELECT * INTO receipt FROM security.sweep_claim_receipts WHERE id=intent.receipt_id;
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 IF NOT security.dispatch_sweep_control_matches(c,receipt) OR intent.confirmed_until IS NULL
  OR intent.confirmed_until<=clock_timestamp() OR security.browser_original_human_record(origin) IS NULL
  OR NOT security.browser_teardown_receipt_live(intent) THEN
  RAISE EXCEPTION 'Original browser effect source refused' USING ERRCODE='42501'; END IF;
 UPDATE security.browser_teardown_intents SET effect_backend=pg_backend_pid(),effect_xid=pg_current_xact_id()
  WHERE id=intent.id RETURNING * INTO intent;
 RETURN intent;
END $begin$;
ALTER FUNCTION security.browser_teardown_effect_begin(jsonb,text,boolean) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.browser_teardown_effect_begin(jsonb,text,boolean) FROM PUBLIC;

CREATE FUNCTION security.dispatch_reduce_original_browser_teardown(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $reduce$
DECLARE intent security.browser_teardown_intents:=security.browser_teardown_effect_begin(input,'dispatch_reduce_original_browser_teardown');
 stamp timestamptz:=clock_timestamp()::timestamp(3); changed boolean;
BEGIN
 IF intent.phase='reduced' THEN RETURN '{"changed":false}'::jsonb; END IF;
 UPDATE security.browser_teardown_intents SET reduced_at=stamp WHERE id=intent.id;
 UPDATE public.agent_cards SET status='expired',updated_at=stamp WHERE id=intent.card_id AND status='open'; changed:=FOUND;
 UPDATE public.browser_personal_access_grants SET status='expired',revoked_at=stamp WHERE id=intent.grant_id
  AND status IN ('pending','active');
 IF NOT FOUND THEN RAISE EXCEPTION 'Original browser grant reduction lost' USING ERRCODE='42501'; END IF;
 UPDATE public.runs SET status='cancelled',finished_at=stamp WHERE id=intent.run_id AND status='waiting_input';
 IF NOT FOUND THEN RAISE EXCEPTION 'Original browser parked run reduction lost' USING ERRCODE='42501'; END IF;
 UPDATE public.cloud_browser_sessions SET status='releasing',connect_capability_ciphertext=NULL,origin_gate=NULL,
  released_by='expired_browser_login_card' WHERE id=intent.browser_session_id AND status IN ('allocating','active');
 IF NOT FOUND THEN RAISE EXCEPTION 'Original browser session reduction lost' USING ERRCODE='42501'; END IF;
 UPDATE security.browser_teardown_intents SET phase='reduced',reduced_at=stamp WHERE id=intent.id RETURNING * INTO intent;
 IF NOT security.browser_teardown_metadata_matches(intent) OR NOT security.browser_teardown_receipt_live(intent)
  OR intent.confirmed_until<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original browser reduction expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('changed',changed);
END $reduce$;

CREATE FUNCTION security.dispatch_assert_original_browser_teardown(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $assert$
DECLARE intent security.browser_teardown_intents:=security.browser_teardown_effect_begin(input,'dispatch_assert_original_browser_teardown');
BEGIN RETURN intent.phase IN ('prepared','reduced'); END $assert$;

GRANT UPDATE(ended_at) ON public.cloud_browser_sessions TO nessie_dispatch_broker_owner;
CREATE FUNCTION security.dispatch_complete_original_browser_teardown(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $complete$
DECLARE intent security.browser_teardown_intents:=security.browser_teardown_effect_begin(input,
 'dispatch_complete_original_browser_teardown',true); stamp timestamptz:=clock_timestamp()::timestamp(3);
BEGIN
 IF intent.phase<>'reduced' THEN RAISE EXCEPTION 'Original browser reduction required' USING ERRCODE='42501'; END IF;
 IF input->>'outcome'='deferred' THEN RETURN '{"changed":false}'::jsonb; END IF;
 UPDATE security.browser_teardown_intents SET completed_at=stamp WHERE id=intent.id;
 UPDATE public.cloud_browser_sessions SET status='released',ended_at=stamp
  WHERE id=intent.browser_session_id AND status='releasing';
 IF NOT FOUND THEN RAISE EXCEPTION 'Original browser completion lost' USING ERRCODE='42501'; END IF;
 UPDATE security.browser_teardown_intents SET phase='completed' WHERE id=intent.id RETURNING * INTO intent;
 UPDATE security.sweep_claim_receipts SET effect_backend_pid=pg_backend_pid(),effect_full_xid=pg_current_xact_id()::text,
  effect_terminal=true,settled_at=stamp WHERE id=intent.receipt_id;
 IF NOT security.browser_teardown_receipt_live(intent) OR NOT security.browser_teardown_metadata_matches(intent) THEN
  RAISE EXCEPTION 'Original browser completion expired' USING ERRCODE='42501'; END IF;
 RETURN '{"changed":true}'::jsonb;
END $complete$;

-- Every private intent write verifies its exact source again at commit.
CREATE FUNCTION security.recheck_original_browser_teardown_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE intent security.browser_teardown_intents; origin security.browser_grant_origins;
 c jsonb:=security.current_control(); human jsonb; receipt security.sweep_claim_receipts;
BEGIN
 SELECT * INTO intent FROM security.browser_teardown_intents WHERE id=NEW.id;
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 SELECT * INTO receipt FROM security.sweep_claim_receipts WHERE id=intent.receipt_id;
 human:=security.browser_original_human_record(origin);
 IF c IS NULL OR intent.effect_backend<>pg_backend_pid() OR intent.effect_xid<>pg_current_xact_id()
  OR (c->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 OR human IS NULL
  OR NOT security.browser_teardown_receipt_live(intent) OR NOT security.browser_teardown_metadata_matches(intent) THEN
  RAISE EXCEPTION 'Original browser source expired before commit' USING ERRCODE='42501'; END IF;
 IF c->>'operation'='dispatch_confirm_original_browser_teardown_admission' THEN
  IF c->>'kind'<>'interactive_session' OR EXISTS(SELECT 1 FROM unnest(ARRAY['organizationId','teamId','principalId',
   'subjectVersion','authorityRef','authorityFence','externalOrganizationId','externalTeamId','uoaSubject',
   'uoaTokenVersion','evidenceDigest']) k WHERE c->>k IS DISTINCT FROM human->>k) THEN
   RAISE EXCEPTION 'Original browser confirmation changed before commit' USING ERRCODE='42501'; END IF;
 ELSIF c->>'operation' NOT IN ('dispatch_prepare_original_browser_teardown','dispatch_reduce_original_browser_teardown',
  'dispatch_assert_original_browser_teardown','dispatch_complete_original_browser_teardown')
  OR NOT security.dispatch_sweep_control_matches(c,receipt) THEN
  RAISE EXCEPTION 'Original browser effect changed before commit' USING ERRCODE='42501'; END IF;
 IF c->>'operation' IN ('dispatch_reduce_original_browser_teardown','dispatch_assert_original_browser_teardown',
  'dispatch_complete_original_browser_teardown') AND (intent.confirmed_until IS NULL OR intent.confirmed_until<=clock_timestamp()) THEN
  RAISE EXCEPTION 'Original browser human confirmation expired before commit' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_original_browser_teardown_commit() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.recheck_original_browser_teardown_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_browser_teardown_commit AFTER INSERT OR UPDATE ON security.browser_teardown_intents
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_browser_teardown_commit();

ALTER FUNCTION security.dispatch_reduce_original_browser_teardown(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_original_browser_teardown(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_original_browser_teardown(jsonb) TO nessie_dispatch_control;

ALTER FUNCTION security.dispatch_assert_original_browser_teardown(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_assert_original_browser_teardown(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_assert_original_browser_teardown(jsonb) TO nessie_dispatch_control;

ALTER FUNCTION security.dispatch_complete_original_browser_teardown(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_complete_original_browser_teardown(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_complete_original_browser_teardown(jsonb) TO nessie_dispatch_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('browser_teardown_receipt_live','read_original_browser_teardown_target','browser_teardown_effect_begin','dispatch_reduce_original_browser_teardown','dispatch_assert_original_browser_teardown','dispatch_complete_original_browser_teardown','recheck_original_browser_teardown_commit');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('browser_teardown_metadata_matches') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['browser_teardown_intents']);
SELECT security.record_table_contracts('public',ARRAY['cloud_browser_sessions']);
