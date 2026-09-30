-- Derive original source snapshots in the same pinned transaction.
CREATE OR REPLACE FUNCTION security.guard_source_envelope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $source$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb; original jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF TG_ARGV[0]='snapshot' THEN
   IF to_regprocedure('security.capture_queue_source_authority()') IS NULL THEN
    RAISE EXCEPTION 'Original source capture is missing' USING ERRCODE='42501';
   END IF;
   original := security.capture_queue_source_authority();
   IF original IS NULL OR original->>'id' IS NULL OR original->>'fence' IS NULL
    OR original->>'fence' !~ '^[0-9a-f]{64}$'
    OR (NEW.source_authority_ref IS NOT NULL AND NEW.source_authority_ref::text<>original->>'id')
    OR (NEW.source_authority_fence IS NOT NULL AND NEW.source_authority_fence<>original->>'fence') THEN
    RAISE EXCEPTION 'Original source snapshot mismatch' USING ERRCODE='23514';
   END IF;
   NEW.source_authority_ref := (original->>'id')::uuid;
   NEW.source_authority_fence := original->>'fence';
   incoming := to_jsonb(NEW);
  END IF;
  IF NEW.source_authority_ref IS NULL THEN RETURN NEW; END IF;
  IF TG_ARGV[0]='anchor' THEN
   RAISE EXCEPTION 'Configured source requires fixed capture after creation' USING ERRCODE='23514';
  END IF;
  IF to_regprocedure('security.source_snapshot_permitted(text,jsonb)') IS NULL THEN
   RAISE EXCEPTION 'Source snapshot proof is missing' USING ERRCODE='42501';
  END IF;
  IF NOT security.source_snapshot_permitted(TG_TABLE_NAME,incoming) THEN
   RAISE EXCEPTION 'Source snapshot refused' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
 END IF;
 previous := to_jsonb(OLD);
 IF incoming->'source_authority_ref' IS NOT DISTINCT FROM previous->'source_authority_ref'
  AND incoming->'source_authority_fence' IS NOT DISTINCT FROM previous->'source_authority_fence' THEN RETURN NEW; END IF;
 IF TG_ARGV[0]<>'anchor' OR NOT pg_has_role(session_user,'nessie_auth_control','MEMBER')
  OR incoming-ARRAY['source_authority_ref','source_authority_fence']
    IS DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
  RAISE EXCEPTION 'Source snapshot is immutable' USING ERRCODE='23514';
 END IF;
 IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
 END IF;
 IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,incoming) THEN
  RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $source$;
ALTER FUNCTION security.guard_source_envelope() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.guard_source_envelope() FROM PUBLIC;

UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('guard_source_envelope') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
