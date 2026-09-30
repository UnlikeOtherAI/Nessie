-- Retire only the exact ordered prerequisite before immutable302 creates its
-- final typed verifier. A previously installed final verifier is preserved.
DO $retire$
DECLARE original oid:=to_regprocedure('security.claim_control_source_metadata(jsonb)'); function_row pg_proc;
BEGIN
 IF original IS NULL THEN RETURN; END IF;
 SELECT * INTO function_row FROM pg_proc WHERE oid=original;
 IF encode(public.digest(function_row.prosrc,'sha256'),'hex')='9829ac6dc3957fa66effb7eb614584aa64549c9443b14bdfba9e9e5217c5c729' THEN
  IF function_row.proowner<>'nessie_dispatch_broker_owner'::regrole OR NOT function_row.prosecdef
   OR function_row.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, security']::text[]
   OR NOT EXISTS(SELECT 1 FROM security.protected_catalogue c WHERE c.schema_name='security'
    AND c.object_name='claim_control_source_metadata' AND c.object_kind='function' AND c.signature='3802'
    AND c.definition_digest=security.function_contract_digest(original)
    AND c.privilege_digest=encode(public.digest(COALESCE(function_row.proacl::text,'')||':'
      ||function_row.proowner::text,'sha256'),'hex')) THEN
   RAISE EXCEPTION 'Original policy source prerequisite contract changed' USING ERRCODE='42501';
  END IF;
  DELETE FROM security.protected_catalogue WHERE schema_name='security' AND object_kind='function'
   AND object_name='claim_control_source_metadata' AND signature='3802';
  DROP FUNCTION security.claim_control_source_metadata(jsonb);
 END IF;
END $retire$;
