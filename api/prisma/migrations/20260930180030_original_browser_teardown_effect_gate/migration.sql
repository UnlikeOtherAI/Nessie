-- This successor follows immutable313/314 and the1800 generated-state repair.
-- It adds only the exact metadata effects of the original312 intent.
CREATE FUNCTION security.browser_teardown_write_permitted(target_table text,verb text,old_row jsonb,new_row jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE c jsonb:=security.current_control(); intent security.browser_teardown_intents;
 origin security.browser_grant_origins; receipt security.sweep_claim_receipts; allowed text[]; permitted boolean:=false;
BEGIN
 IF verb<>'update' OR c IS NULL OR c->>'operation' NOT IN ('dispatch_reduce_original_browser_teardown',
  'dispatch_complete_original_browser_teardown') OR c->>'kind'<>'sweep_receipt' THEN RETURN false; END IF;
 SELECT * INTO intent FROM security.browser_teardown_intents WHERE receipt_id=(c->>'authorityRef')::uuid
  AND effect_backend=pg_backend_pid() AND effect_xid=pg_current_xact_id();
 SELECT * INTO receipt FROM security.sweep_claim_receipts WHERE id=intent.receipt_id;
 SELECT * INTO origin FROM security.browser_grant_origins WHERE grant_id=intent.grant_id;
 IF intent.id IS NULL OR (c->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR NOT security.dispatch_sweep_control_matches(c,receipt) OR NOT security.browser_teardown_receipt_live(intent)
  OR intent.confirmed_until IS NULL OR intent.confirmed_until<=clock_timestamp()
  OR security.browser_original_human_record(origin) IS NULL
  OR old_row->>'organization_id' IS DISTINCT FROM intent.organization_id::text
  OR old_row->>'team_id' IS DISTINCT FROM intent.team_id::text OR old_row->>'isolation_state'<>'active' THEN RETURN false; END IF;
 IF c->>'operation'='dispatch_reduce_original_browser_teardown' AND intent.phase='prepared' THEN
  CASE target_table
  WHEN 'agent_cards' THEN
   allowed:=ARRAY['status','updated_at']; permitted:=old_row->>'id'=intent.card_id::text AND old_row->>'status'='open'
    AND new_row->>'status'='expired' AND (new_row->>'updated_at')::timestamptz=intent.reduced_at;
  WHEN 'browser_personal_access_grants' THEN
   allowed:=ARRAY['status','revoked_at']; permitted:=old_row->>'id'=intent.grant_id::text
    AND old_row->>'status' IN ('pending','active') AND new_row->>'status'='expired'
    AND (new_row->>'revoked_at')::timestamptz=intent.reduced_at;
  WHEN 'runs' THEN
   allowed:=ARRAY['status','finished_at']; permitted:=old_row->>'id'=intent.run_id::text
    AND old_row->>'status'='waiting_input' AND new_row->>'status'='cancelled'
    AND (new_row->>'finished_at')::timestamptz=intent.reduced_at;
  WHEN 'cloud_browser_sessions' THEN
   allowed:=ARRAY['status','connect_capability_ciphertext','origin_gate','released_by'];
   permitted:=old_row->>'id'=intent.browser_session_id::text AND old_row->>'status' IN ('allocating','active')
    AND new_row->>'status'='releasing' AND new_row->>'connect_capability_ciphertext' IS NULL
    AND new_row->>'origin_gate' IS NULL AND new_row->>'released_by'='expired_browser_login_card';
  ELSE RETURN false; END CASE;
 ELSIF c->>'operation'='dispatch_complete_original_browser_teardown' AND intent.phase='reduced'
  AND target_table='cloud_browser_sessions' THEN
  allowed:=ARRAY['status','ended_at']; permitted:=old_row->>'id'=intent.browser_session_id::text
   AND old_row->>'status'='releasing' AND new_row->>'status'='released'
   AND (new_row->>'ended_at')::timestamptz=intent.completed_at;
 ELSE RETURN false; END IF;
 -- A BEFORE trigger sees NULL for the generated field; it is recomputed only
 -- from isolation_state after this exact immutable-owner comparison passes.
 RETURN COALESCE(permitted,false) AND (old_row-(allowed||ARRAY['active_reference_state']))
  IS NOT DISTINCT FROM (new_row-(allowed||ARRAY['active_reference_state']));
END $write$;
ALTER FUNCTION security.browser_teardown_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.browser_teardown_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;
ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb)
 RENAME TO dispatch_maintenance_write_before_browser;
UPDATE security.protected_catalogue SET object_name='dispatch_maintenance_write_before_browser'
 WHERE schema_name='security' AND object_name='dispatch_maintenance_write_permitted' AND object_kind='function'
  AND signature='25 25 3802 3802';
CREATE FUNCTION security.dispatch_maintenance_write_permitted(target_table text,verb text,old_row jsonb,new_row jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $gate$
BEGIN
 IF security.current_control()->>'operation' IN ('dispatch_reduce_original_browser_teardown',
  'dispatch_complete_original_browser_teardown') THEN
  RETURN security.browser_teardown_write_permitted(target_table,verb,old_row,new_row);
 END IF;
 RETURN security.dispatch_maintenance_write_before_browser(target_table,verb,old_row,new_row);
END $gate$;
ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('browser_teardown_write_permitted','dispatch_maintenance_write_permitted');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_maintenance_write_before_browser') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
