-- Reuse the fixed control cadence; no caller supplies a retention window.
ALTER FUNCTION security.dispatch_tick_cadence(text) RENAME TO dispatch_tick_cadence_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_tick_cadence_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_tick_cadence' AND object_kind='function' AND signature='25';
CREATE FUNCTION security.dispatch_tick_cadence(kind text) RETURNS integer
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $cadence$
 SELECT CASE WHEN $1='realtime_replay_prune' THEN 60 ELSE security.dispatch_tick_cadence_before_replay($1) END
$cadence$;
ALTER FUNCTION security.dispatch_tick_cadence(text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_tick_cadence(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_tick_cadence(text) TO nessie_dispatch_control;

ALTER TABLE security.sweep_claim_receipts ADD COLUMN replay_tick_receipt_id uuid,
 ADD COLUMN replay_tick_fence text, ADD COLUMN replay_tick_nonce_digest text;
ALTER TABLE security.sweep_claim_receipts ADD CONSTRAINT original_replay_tick_tuple
 CHECK((replay_tick_receipt_id IS NULL AND replay_tick_fence IS NULL AND replay_tick_nonce_digest IS NULL)
  OR (kind='realtime_replay_prune' AND replay_tick_receipt_id IS NOT NULL
   AND replay_tick_fence IS NOT NULL AND replay_tick_nonce_digest IS NOT NULL
   AND replay_tick_fence ~ '^[0-9a-f]{64}$' AND replay_tick_nonce_digest ~ '^[0-9a-f]{64}$'));
ALTER TABLE security.sweep_claim_receipts ADD CONSTRAINT original_replay_tick
 FOREIGN KEY(replay_tick_receipt_id) REFERENCES security.control_tick_claims(id) ON DELETE RESTRICT;

CREATE FUNCTION security.dispatch_replay_tick_live(receipt security.sweep_claim_receipts) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $live$
 SELECT receipt.kind='realtime_replay_prune' AND receipt.source_variant IN ('primary','thread_stream_event')
  AND receipt.replay_tick_receipt_id IS NOT NULL AND EXISTS(
   SELECT 1 FROM security.control_tick_claims t JOIN security.worker_boot_receipts b ON b.id=t.worker_boot_id
    JOIN security.scope_deployments d ON d.singleton AND d.active
     AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE t.id=receipt.replay_tick_receipt_id AND t.fence=receipt.replay_tick_fence
    AND t.nonce_digest=receipt.replay_tick_nonce_digest AND t.tick_kind='realtime_replay_prune'
    AND t.worker_boot_id=receipt.worker_boot_id AND t.settled_at IS NULL AND t.lease_expires_at>clock_timestamp()
    AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp())
$live$;
ALTER FUNCTION security.dispatch_replay_tick_live(security.sweep_claim_receipts) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_replay_tick_live(security.sweep_claim_receipts) FROM PUBLIC;

ALTER FUNCTION security.dispatch_sweep_proof(jsonb) RENAME TO dispatch_sweep_proof_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_sweep_proof_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_sweep_proof' AND object_kind='function' AND signature='3802';
CREATE FUNCTION security.dispatch_sweep_proof(input jsonb) RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $proof$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_sweep_proof_before_replay(input);
BEGIN
 IF receipt.kind='realtime_replay_prune' AND NOT security.dispatch_replay_tick_live(receipt) THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 RETURN receipt;
END $proof$;
ALTER FUNCTION security.dispatch_sweep_proof(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_sweep_proof(jsonb) FROM PUBLIC;

-- Preserve every older selector and source branch; only this kind is corrected.
ALTER FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) RENAME TO dispatch_candidate_rows_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_candidate_rows_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_candidate_rows' AND object_kind='function'
  AND signature='25 25 25 16';
ALTER FUNCTION security.dispatch_variant_names(text) RENAME TO dispatch_variant_names_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_variant_names_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_variant_names' AND object_kind='function' AND signature='25';
CREATE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE WHEN $1='realtime_replay_prune' THEN ARRAY['primary','thread_stream_event']::text[]
  ELSE security.dispatch_variant_names_before_replay($1) END
$variants$;
ALTER FUNCTION security.dispatch_variant_names(text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_variant_names(text) FROM PUBLIC;

-- The old compiled RPC still serves all other kinds. Replay needs its original
-- tick-bound batch and cannot borrow the unrestricted sweep-page entry.
ALTER FUNCTION security.dispatch_claim_sweep_page(jsonb) RENAME TO dispatch_claim_sweep_page_before_replay;
REVOKE EXECUTE ON FUNCTION security.dispatch_claim_sweep_page_before_replay(jsonb) FROM nessie_dispatch_control;
UPDATE security.protected_catalogue SET object_name='dispatch_claim_sweep_page_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_claim_sweep_page' AND object_kind='function' AND signature='3802';
CREATE FUNCTION security.dispatch_claim_sweep_page(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $page$
BEGIN
 PERFORM security.require_control(input,'dispatch_claim_sweep_page','nessie_dispatch_control');
 IF input->>'kind'='realtime_replay_prune' THEN
  RAISE EXCEPTION 'Original replay tick required' USING ERRCODE='42501'; END IF;
 RETURN security.dispatch_claim_sweep_page_before_replay(input);
END $page$;
ALTER FUNCTION security.dispatch_claim_sweep_page(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_claim_sweep_page(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_claim_sweep_page(jsonb) TO nessie_dispatch_control;
