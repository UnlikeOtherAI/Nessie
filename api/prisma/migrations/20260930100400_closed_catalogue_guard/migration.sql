-- Exact catalogue/privilege attestation. New migrations must register exact objects and refresh only their contracts.
ALTER TABLE security.protected_catalogue ADD COLUMN privilege_digest text;
GRANT SELECT ON security.protected_catalogue TO nessie_catalogue_guard;
CREATE POLICY catalogue_guard ON security.protected_catalogue TO nessie_catalogue_guard USING(true);

CREATE FUNCTION security.table_contract_digest(object_oid oid) RETURNS text LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,security AS $digest$
SELECT encode(public.digest(jsonb_build_object(
 'owner',c.relowner,'kind',c.relkind,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'acl',c.relacl,
 'columns',(SELECT jsonb_agg(jsonb_build_array(attname,atttypid,atttypmod,attnotnull,attgenerated) ORDER BY attnum)
   FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) ORDER BY conname)
   FROM pg_constraint WHERE conrelid=c.oid),
 'policies',(SELECT jsonb_agg(jsonb_build_array(polname,polcmd,polpermissive,polroles,pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid)) ORDER BY polname)
   FROM pg_policy WHERE polrelid=c.oid),
 'triggers',(SELECT jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) ORDER BY tgname)
   FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal)
)::text,'sha256'),'hex') FROM pg_class c WHERE c.oid=object_oid
$digest$;
REVOKE ALL ON FUNCTION security.table_contract_digest(oid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.table_contract_digest(oid) TO nessie_catalogue_guard;

CREATE FUNCTION security.record_table_contracts(target_schema name,object_names text[]) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $record$
DECLARE item text; object_oid oid;
BEGIN
  FOREACH item IN ARRAY object_names LOOP
    IF NOT EXISTS(SELECT 1 FROM security.protected_catalogue WHERE schema_name=target_schema AND object_name=item
      AND object_kind IN ('table','sequence')) THEN RAISE EXCEPTION 'Object is not in the frozen registry'; END IF;
    SELECT c.oid INTO object_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=target_schema AND c.relname=item;
    IF object_oid IS NULL THEN RAISE EXCEPTION 'Registered object is missing'; END IF;
    UPDATE security.protected_catalogue SET definition_digest=security.table_contract_digest(object_oid)
      WHERE schema_name=target_schema AND object_name=item AND object_kind IN ('table','sequence');
  END LOOP;
END $record$;
REVOKE ALL ON FUNCTION security.record_table_contracts(name,text[]) FROM PUBLIC;

CREATE FUNCTION security.check_serving_role(expected_class text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $role$
DECLARE login_oid oid; role_name text;
BEGIN
  IF expected_class NOT IN ('nessie_runtime','nessie_auth_control','nessie_policy_control','nessie_dispatch_control','nessie_descriptor_control')
    OR NOT pg_has_role(session_user,expected_class,'MEMBER') THEN RETURN false; END IF;
  SELECT oid INTO login_oid FROM pg_roles WHERE rolname=session_user AND rolcanlogin AND NOT rolsuper
    AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication;
  IF login_oid IS NULL OR EXISTS(SELECT 1 FROM pg_class WHERE relowner=login_oid)
    OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspowner=login_oid) OR EXISTS(SELECT 1 FROM pg_proc WHERE proowner=login_oid) THEN RETURN false; END IF;
  FOR role_name IN SELECT rolname FROM pg_roles WHERE oid<>login_oid LOOP
    IF role_name<>expected_class AND pg_has_role(session_user,role_name,'MEMBER') THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $role$;
ALTER FUNCTION security.check_serving_role(text) OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.check_serving_role(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.check_serving_role(text) TO nessie_runtime,nessie_auth_control,nessie_policy_control,nessie_dispatch_control,nessie_descriptor_control;

CREATE FUNCTION security.check_runtime_catalogue() RETURNS boolean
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
    AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM encode(public.digest(pg_get_functiondef(p.oid),'sha256'),'hex')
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

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,definition_digest)
 SELECT 'public',extname,'extension',extversion FROM pg_extension WHERE extname IN ('pgcrypto','vector','pg_trgm');
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,encode(public.digest(pg_get_functiondef(p.oid),'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('table_contract_digest','record_table_contracts','check_serving_role','check_runtime_catalogue');
UPDATE security.protected_catalogue r SET privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE r.object_kind='function' AND r.schema_name=n.nspname
 AND r.object_name=p.proname AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',array_agg(object_name)) FROM security.protected_catalogue WHERE schema_name='public' AND object_kind IN ('table','sequence');
SELECT security.record_table_contracts('security',array_agg(object_name)) FROM security.protected_catalogue WHERE schema_name='security' AND object_kind='table';
