-- Immutable302 recreates the fixed original-source verifier. Restore only
-- POLICY's private invocation, with no login or source-table access.
GRANT EXECUTE ON FUNCTION security.claim_control_source_metadata(jsonb) TO nessie_policy_broker_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname='claim_control_source_metadata' AND p.proargtypes='3802'::oidvector
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
  SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
