-- Forward-only catalogue repair for 20261001090001_original_notification_materialization.
-- That committed migration added the deferred original-commit trigger on
-- security.notification_intent_effects and the owner sequence privileges on
-- public.realtime_events_id_seq, but its closing attestation named only the
-- public tables, so the two frozen registry rows still hold their previous
-- fingerprints. The owned-fixture diagnostic proved that reversing exactly
-- these two mutations restores both objects to their exact registered
-- definition and structure digests. This migration therefore reverses only
-- them, refuses unless both objects equal their frozen rows exactly (any
-- unrelated drift aborts the deploy), then recreates the identical trigger
-- and privileges and re-attests only these two objects. No function, role,
-- policy, guard or other grant changes; the five closed catalogue guards and
-- FORCE RLS are untouched.
BEGIN;

DROP TRIGGER original_notification_materialization ON security.notification_intent_effects;
REVOKE USAGE,SELECT ON SEQUENCE public.realtime_events_id_seq FROM nessie_notification_commit_owner;

-- With only the two intended mutations reversed, both live objects must equal
-- their frozen registered rows byte-for-byte, in definition and in structure.
DO $contract$
DECLARE
  effects_oid oid;
  sequence_oid oid;
  frozen_definition text;
  frozen_structure text;
BEGIN
  SELECT c.oid INTO effects_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='security' AND c.relname='notification_intent_effects' AND c.relkind='r';
  SELECT c.oid INTO sequence_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname='realtime_events_id_seq' AND c.relkind='S';
  IF effects_oid IS NULL OR sequence_oid IS NULL THEN
    RAISE EXCEPTION 'Registered original notification contract object is missing' USING ERRCODE='42501';
  END IF;
  SELECT r.definition_digest,r.structure_digest INTO frozen_definition,frozen_structure
   FROM security.protected_catalogue r
   WHERE r.schema_name='security' AND r.object_name='notification_intent_effects' AND r.object_kind='table';
  IF NOT FOUND OR frozen_definition IS DISTINCT FROM security.table_contract_digest(effects_oid)
    OR frozen_structure IS DISTINCT FROM security.table_structure_digest(effects_oid) THEN
    RAISE EXCEPTION 'The frozen notification_intent_effects contract was not restored exactly' USING ERRCODE='42501';
  END IF;
  SELECT r.definition_digest,r.structure_digest INTO frozen_definition,frozen_structure
   FROM security.protected_catalogue r
   WHERE r.schema_name='public' AND r.object_name='realtime_events_id_seq' AND r.object_kind='sequence';
  IF NOT FOUND OR frozen_definition IS DISTINCT FROM security.table_contract_digest(sequence_oid)
    OR frozen_structure IS DISTINCT FROM security.table_structure_digest(sequence_oid) THEN
    RAISE EXCEPTION 'The frozen realtime_events_id_seq contract was not restored exactly' USING ERRCODE='42501';
  END IF;
END $contract$;

-- The same deferred original-commit trigger and the same owner sequence
-- privileges, exactly as committed090001 installed them.
CREATE CONSTRAINT TRIGGER original_notification_materialization AFTER INSERT ON security.notification_intent_effects
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_notification_intent_effect();
GRANT USAGE,SELECT ON SEQUENCE public.realtime_events_id_seq TO nessie_notification_commit_owner;

DO $restored$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='security' AND c.relname='notification_intent_effects'
     AND t.tgname='original_notification_materialization' AND NOT t.tgisinternal)
    OR NOT has_sequence_privilege('nessie_notification_commit_owner','public.realtime_events_id_seq','USAGE,SELECT') THEN
    RAISE EXCEPTION 'The original notification commit contract was not restored' USING ERRCODE='42501';
  END IF;
END $restored$;

SELECT security.record_table_contracts('security',ARRAY['notification_intent_effects']);
SELECT security.record_table_contracts('public',ARRAY['realtime_events_id_seq']);

COMMIT;
