-- The original compiled RPC consumes its transaction-bound control nonce once.
-- Only the refused replay lane validates locally; ordinary kinds delegate to
-- that original validation instead of consuming the same nonce twice.
CREATE OR REPLACE FUNCTION security.dispatch_claim_sweep_page(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $page$
BEGIN
 IF input->>'kind'='realtime_replay_prune' THEN
  PERFORM security.require_control(input,'dispatch_claim_sweep_page','nessie_dispatch_control');
  RAISE EXCEPTION 'Original replay tick required' USING ERRCODE='42501'; END IF;
 RETURN security.dispatch_claim_sweep_page_before_replay(input);
END $page$;
UPDATE security.protected_catalogue r
 SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='dispatch_claim_sweep_page'
 AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function'
 AND r.signature=p.proargtypes::text;
