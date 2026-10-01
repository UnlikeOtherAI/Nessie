-- Product timestamp-without-timezone columns contain UTC. A fixed broker must
-- include an explicit offset on the wire so the API host timezone cannot
-- reinterpret a live original Agent/Voice expiry. Source predicates are intact.
DO $utc_projection$
DECLARE
 target regprocedure:='security.auth_inspect_original_scoped_credential(jsonb)'::regprocedure;
 original_body text;
 original_definition text;
 original_attributes jsonb;
 needle constant text:='''expiresAt'',c.expires_at';
 replacement constant text:='''expiresAt'',c.expires_at AT TIME ZONE ''UTC''';
BEGIN
 SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'
 INTO original_body,original_definition,original_attributes FROM pg_proc p WHERE p.oid=target;
 IF position(replacement IN original_body)>0
  OR (length(original_body)-length(replace(original_body,needle,'')))/length(needle)<>2 THEN
  RAISE EXCEPTION 'Original credential expiry projection contract changed' USING ERRCODE='42501';
 END IF;
 EXECUTE replace(original_definition,needle,replacement);
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM original_attributes THEN
  RAISE EXCEPTION 'Original credential projection attributes changed' USING ERRCODE='42501';
 END IF;
END $utc_projection$;

UPDATE security.protected_catalogue c
 SET definition_digest=security.function_contract_digest(p.oid)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='auth_inspect_original_scoped_credential'
 AND c.schema_name=n.nspname AND c.object_name=p.proname
 AND c.object_kind='function' AND c.signature=p.proargtypes::text;
