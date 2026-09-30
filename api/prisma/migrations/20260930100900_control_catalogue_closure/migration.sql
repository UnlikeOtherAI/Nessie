-- Explicit control role catalogue checks; unrelated function grants also fail closed.
CREATE FUNCTION security.check_closed_catalogue(expected_class text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $catalogue$
BEGIN
  IF NOT security.check_serving_role(expected_class) THEN RETURN false; END IF;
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
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('public','security','pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'
      AND has_function_privilege(session_user,p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
        JOIN security.protected_catalogue r ON r.object_kind='extension' AND r.object_name=e.extname
          AND r.definition_digest=e.extversion WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'))
    THEN RETURN false; END IF;
  RETURN true;
END $catalogue$;
ALTER FUNCTION security.check_closed_catalogue(text) OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.check_closed_catalogue(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.check_closed_catalogue(text) TO nessie_runtime,nessie_auth_control,
  nessie_policy_control,nessie_dispatch_control,nessie_descriptor_control;
CREATE OR REPLACE FUNCTION security.check_runtime_catalogue() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,security AS $guard$
 SELECT security.check_closed_catalogue('nessie_runtime')
$guard$;
ALTER FUNCTION security.check_runtime_catalogue() OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.check_runtime_catalogue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.check_runtime_catalogue() TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='check_closed_catalogue';
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname='check_runtime_catalogue' AND r.schema_name=n.nspname AND r.object_name=p.proname
 AND r.object_kind='function' AND r.signature=p.proargtypes::text;
