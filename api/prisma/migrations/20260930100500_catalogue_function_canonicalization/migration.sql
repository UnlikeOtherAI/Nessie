-- Canonical function attestation under the same fixed search_path at recording and verification.
CREATE FUNCTION security.function_contract_digest(object_oid oid) RETURNS text LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,security AS $digest$
 SELECT encode(public.digest(pg_get_functiondef(object_oid),'sha256'),'hex')
$digest$;
REVOKE ALL ON FUNCTION security.function_contract_digest(oid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.function_contract_digest(oid) TO nessie_catalogue_guard;
ALTER SEQUENCE public.platform_news_publication_version_seq OWNER TO nessie_data_owner;
REVOKE ALL ON SEQUENCE public.platform_news_publication_version_seq FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind) VALUES('public','platform_news_publication_version_seq','sequence');
DO $function$ DECLARE item record; BEGIN
 FOR item IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='scoped_thought_candidates' LOOP
 EXECUTE format('ALTER FUNCTION %s SECURITY INVOKER',item.oid::regprocedure);
 EXECUTE format('ALTER FUNCTION %s SET search_path=pg_catalog,public',item.oid::regprocedure);
 EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_data_owner',item.oid::regprocedure);
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',item.oid::regprocedure);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',item.oid::regprocedure);
 INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest)
 SELECT 'public',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid) FROM pg_proc p WHERE p.oid=item.oid;
 END LOOP; END $function$;
DO $function$ DECLARE item record; BEGIN
 FOR item IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='match_thoughts_in_scopes' LOOP
 EXECUTE format('ALTER FUNCTION %s SECURITY INVOKER',item.oid::regprocedure);
 EXECUTE format('ALTER FUNCTION %s SET search_path=pg_catalog,public',item.oid::regprocedure);
 EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_data_owner',item.oid::regprocedure);
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',item.oid::regprocedure);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',item.oid::regprocedure);
 INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest)
 SELECT 'public',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid) FROM pg_proc p WHERE p.oid=item.oid;
 END LOOP; END $function$;
CREATE OR REPLACE FUNCTION security.check_runtime_catalogue() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $catalogue$
BEGIN
  IF NOT security.check_serving_role('nessie_runtime') THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=c.relname
      AND r.object_kind=CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END
    WHERE n.nspname IN ('public','security') AND c.relkind IN ('r','p','S','v','m','f') AND c.relname<>'_prisma_migrations'
      AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.table_contract_digest(c.oid)
        OR (c.relkind IN ('r','p') AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)))) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM security.protected_catalogue r LEFT JOIN pg_namespace n ON n.nspname=r.schema_name
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=r.object_name
    WHERE r.object_kind IN ('table','sequence') AND c.oid IS NULL) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=p.proname
      AND r.object_kind='function' AND r.signature=p.proargtypes::text
    WHERE n.nspname IN ('public','security') AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
      JOIN security.protected_catalogue x ON x.object_kind='extension' AND x.object_name=e.extname AND x.definition_digest=e.extversion
      WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
    AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.function_contract_digest(p.oid)
      OR r.privilege_digest IS DISTINCT FROM encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex'))) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_extension e LEFT JOIN security.protected_catalogue r ON r.object_kind='extension' AND r.object_name=e.extname
    WHERE e.extname<>'plpgsql' AND (r.object_name IS NULL OR r.definition_digest<>e.extversion)) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('nessie_data_owner','nessie_scope_verifier','nessie_runtime','nessie_auth_control',
    'nessie_policy_control','nessie_dispatch_control','nessie_descriptor_control','nessie_budget_predicate_owner','nessie_directory_asset_owner',
    'nessie_audit_integrity','nessie_auth_broker_owner','nessie_policy_broker_owner','nessie_dispatch_broker_owner',
    'nessie_descriptor_broker_owner','nessie_catalogue_guard','nessie_audit_anchor_owner')
    AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN RETURN false; END IF;
  IF has_table_privilege(session_user,'public._prisma_migrations','SELECT')
    OR has_table_privilege(session_user,'security.scope_signing_keys','SELECT') THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('public','security','pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' AND c.relkind IN ('r','p','v','m','f')
    AND has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')) THEN RETURN false; END IF;
  RETURN true;
END $catalogue$;
ALTER FUNCTION security.check_runtime_catalogue() OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.check_runtime_catalogue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.check_runtime_catalogue() TO nessie_runtime;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname='function_contract_digest';
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE r.object_kind='function' AND r.schema_name=n.nspname
 AND r.object_name=p.proname AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['platform_news_publication_version_seq']);
