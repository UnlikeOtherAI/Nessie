-- These functions are mandatory conjunctions to the compiled target graph.
-- They never grant a serving role access to a target, and never return a row.
GRANT SELECT(id,organization_id,team_id,isolation_state,wait_run_id,agent_id,thread_id,browser_login)
 ON public.agent_cards TO nessie_scope_verifier;
GRANT SELECT(id,organization_id,team_id,isolation_state,run_id,agent_id,thread_id,user_id,session_id)
 ON public.browser_personal_access_grants TO nessie_scope_verifier;
DO $metadata$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['agent_cards','browser_personal_access_grants'] LOOP
  EXECUTE format('CREATE POLICY fixed_api_mechanical_metadata ON public.%I FOR SELECT TO nessie_scope_verifier USING(true)',name);
 END LOOP;
END $metadata$;

CREATE FUNCTION security.api_mechanical_row_permitted(target jsonb,target_table text,operation text,row_metadata jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $row$
DECLARE scope jsonb := security.verified_scope(); card jsonb; grant_row jsonb;
BEGIN
 IF scope IS NULL OR scope->>'scopeMode'<>'mechanical' OR scope->>'principalKind'<>'service'
  OR scope->>'authorityKind'<>'sweep_claim' OR target->>'id' IS DISTINCT FROM scope->>'sweepTargetId'
  OR target->>'kind' IS DISTINCT FROM scope->>'sweepKind'
  OR target->>'source_variant' IS DISTINCT FROM scope->>'sweepSourceVariant'
  OR target->>'organization_id' IS DISTINCT FROM scope->>'organizationId'
  OR target->>'team_id' IS DISTINCT FROM scope->>'teamId'
  OR row_metadata->>'organization_id' IS DISTINCT FROM scope->>'organizationId'
  OR row_metadata->>'team_id' IS DISTINCT FROM scope->>'teamId' THEN RETURN false; END IF;
 -- Inserts need their own literal shape predicate; an equality path is insufficient.
 IF operation='insert' THEN RETURN false; END IF;
 IF target->>'kind'='api_agent_card_expiry' AND target->>'source_variant'='temporary_login'
  AND target_table IN ('browser_personal_access_grants','cloud_browser_sessions','cloud_browser_connections') THEN
  SELECT jsonb_build_object('wait_run_id',c.wait_run_id,'agent_id',c.agent_id,'thread_id',c.thread_id,
    'browser_login',c.browser_login) INTO card FROM public.agent_cards c
   WHERE c.id=(target->>'target_key')::uuid AND c.organization_id=(scope->>'organizationId')::uuid
   AND c.team_id=(scope->>'teamId')::uuid AND c.isolation_state='active';
  IF card IS NULL OR card->>'wait_run_id' IS NULL
   OR jsonb_typeof(card->'browser_login') IS DISTINCT FROM 'object'
   OR card->'browser_login'-ARRAY['grantId','mode','origins','service']<>'{}'::jsonb
   OR card->'browser_login'->>'mode' IS DISTINCT FROM 'temporary'
   OR jsonb_typeof(card->'browser_login'->'origins') IS DISTINCT FROM 'array'
   OR jsonb_array_length(card->'browser_login'->'origins') NOT BETWEEN 1 AND 20
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(card->'browser_login'->'origins') v WHERE jsonb_typeof(v)<>'string')
   OR length(card->'browser_login'->>'service') NOT BETWEEN 1 AND 200 THEN RETURN false; END IF;
  SELECT jsonb_build_object('id',g.id,'session_id',g.session_id,'run_id',g.run_id,'agent_id',g.agent_id,
    'thread_id',g.thread_id,'user_id',g.user_id) INTO grant_row FROM public.browser_personal_access_grants g
   WHERE g.id=(card->'browser_login'->>'grantId')::uuid AND g.run_id=(card->>'wait_run_id')::uuid
   AND g.agent_id=(card->>'agent_id')::uuid AND g.thread_id=(card->>'thread_id')::uuid
   AND g.organization_id=(scope->>'organizationId')::uuid AND g.team_id=(scope->>'teamId')::uuid
   AND g.isolation_state='active';
  IF grant_row IS NULL THEN RETURN false; END IF;
  IF target_table='browser_personal_access_grants' THEN
   RETURN row_metadata->>'id' IS NOT DISTINCT FROM grant_row->>'id';
  ELSIF target_table='cloud_browser_sessions' THEN
   RETURN row_metadata->>'id' IS NOT DISTINCT FROM grant_row->>'session_id'
    AND row_metadata->>'run_id' IS NOT DISTINCT FROM grant_row->>'run_id'
    AND row_metadata->>'agent_id' IS NOT DISTINCT FROM grant_row->>'agent_id'
    AND row_metadata->>'thread_id' IS NOT DISTINCT FROM grant_row->>'thread_id'
    AND row_metadata->>'requested_by_user_id' IS NOT DISTINCT FROM grant_row->>'user_id';
  END IF;
  -- The graph independently proves the selected session's connection id.
  RETURN operation='select';
 END IF;
 RETURN target->>'kind' IN ('api_approval_expiry','api_agent_card_expiry','api_push_presence_expiry',
  'api_local_inference_expiry','reconcile_protected_grants','reconcile_pa_grants');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $row$;

CREATE FUNCTION security.api_mechanical_update_permitted(target jsonb,target_table text,old_row jsonb,new_row jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $update$
DECLARE kind text := target->>'kind';
BEGIN
 IF NOT security.api_mechanical_row_permitted(target,target_table,'update',old_row) THEN RETURN false; END IF;
 IF kind='api_approval_expiry' THEN
  CASE target_table
   WHEN 'approval_requests' THEN RETURN old_row->>'status'='pending' AND new_row->>'status'='expired'
    AND (old_row->>'expires_at')::timestamptz<=statement_timestamp();
   WHEN 'runs' THEN RETURN old_row->>'status'='waiting_approval' AND new_row->>'status'='failed'
    AND new_row->>'finished_at' IS NOT NULL;
   WHEN 'agents' THEN RETURN old_row->>'status'='waiting_approval' AND new_row->>'status'='idle';
   WHEN 'tasks' THEN RETURN new_row->>'status'='failed';
   ELSE RETURN false;
  END CASE;
 ELSIF kind='api_agent_card_expiry' THEN
  CASE target_table
   WHEN 'agent_cards' THEN RETURN old_row->>'status'='open' AND new_row->>'status'='expired'
    AND (old_row->>'expires_at')::timestamptz<=statement_timestamp();
   WHEN 'runs' THEN RETURN target->>'source_variant'='temporary_login'
    AND old_row->>'status'='waiting_input' AND new_row->>'status'='cancelled' AND new_row->>'finished_at' IS NOT NULL;
   WHEN 'browser_personal_access_grants' THEN RETURN old_row->>'status' IN ('pending','active')
    AND new_row->>'status'='expired' AND new_row->>'revoked_at' IS NOT NULL;
   WHEN 'cloud_browser_sessions' THEN
    IF old_row->>'status' IN ('allocating','active','unknown') AND new_row->>'status'='releasing' THEN
     RETURN new_row->>'connect_capability_ciphertext' IS NULL AND new_row->>'origin_gate' IS NULL;
    END IF;
    RETURN old_row->>'status'='releasing' AND new_row->>'status' IN ('released','unknown')
     AND new_row->>'ended_at' IS NOT NULL AND new_row->>'released_by'='expired_browser_login_card';
   ELSE RETURN false;
  END CASE;
 ELSIF kind='api_local_inference_expiry' THEN
  RETURN target_table='local_inference_attempts' AND target->>'source_variant'='primary'
   AND old_row->>'state' IN ('queued','leased','accepted') AND new_row->>'state'='expired'
   AND (old_row->>'deadline_at')::timestamptz<=statement_timestamp()
   AND new_row->>'failure_reason'='deadline_exceeded' AND new_row->>'terminal_at' IS NOT NULL;
 END IF;
 RETURN false;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $update$;
ALTER FUNCTION security.api_mechanical_row_permitted(jsonb,text,text,jsonb) OWNER TO nessie_scope_verifier;
ALTER FUNCTION security.api_mechanical_update_permitted(jsonb,text,jsonb,jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.api_mechanical_row_permitted(jsonb,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION security.api_mechanical_update_permitted(jsonb,text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.api_mechanical_row_permitted(jsonb,text,text,jsonb),
 security.api_mechanical_update_permitted(jsonb,text,jsonb,jsonb) TO nessie_dispatch_broker_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('api_mechanical_row_permitted','api_mechanical_update_permitted');
SELECT security.record_table_contracts('public',ARRAY['agent_cards','browser_personal_access_grants']);
