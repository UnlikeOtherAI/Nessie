-- Indexes, defaults, column privileges and sequence parameters are security contracts too.
ALTER TABLE security.protected_catalogue ADD COLUMN structure_digest text;
CREATE FUNCTION security.table_structure_digest(object_oid oid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $structure$
 SELECT encode(public.digest(jsonb_build_object(
  'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,a.attacl,
    CASE WHEN d.oid IS NULL THEN NULL ELSE pg_get_expr(d.adbin,d.adrelid) END) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
  'indexes',(SELECT jsonb_agg(jsonb_build_array(i.relname,pg_get_indexdef(i.oid),
    x.indisunique,x.indisprimary,x.indisvalid,x.indisready,x.indisreplident) ORDER BY i.relname)
    FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid WHERE x.indrelid=c.oid),
  'sequence',(SELECT jsonb_build_array(seqtypid,seqstart,seqincrement,seqmax,seqmin,seqcache,seqcycle)
    FROM pg_sequence WHERE seqrelid=c.oid),
  'parents',(SELECT jsonb_agg(jsonb_build_array(n.nspname,p.relname) ORDER BY n.nspname,p.relname)
    FROM pg_inherits h JOIN pg_class p ON p.oid=h.inhparent JOIN pg_namespace n ON n.oid=p.relnamespace
    WHERE h.inhrelid=c.oid)
 )::text,'sha256'),'hex') FROM pg_class c WHERE c.oid=object_oid
$structure$;
REVOKE ALL ON FUNCTION security.table_structure_digest(oid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.table_structure_digest(oid) TO nessie_catalogue_guard;
CREATE OR REPLACE FUNCTION security.record_table_contracts(target_schema name,object_names text[]) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $record$
DECLARE item text; object_oid oid;
BEGIN
 FOREACH item IN ARRAY object_names LOOP
  IF NOT EXISTS(SELECT 1 FROM security.protected_catalogue WHERE schema_name=target_schema AND object_name=item
    AND object_kind IN ('table','sequence')) THEN RAISE EXCEPTION 'Object is not in the frozen registry'; END IF;
  SELECT c.oid INTO object_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=target_schema AND c.relname=item;
  IF object_oid IS NULL THEN RAISE EXCEPTION 'Registered object is missing'; END IF;
  UPDATE security.protected_catalogue SET definition_digest=security.table_contract_digest(object_oid),
    structure_digest=security.table_structure_digest(object_oid)
    WHERE schema_name=target_schema AND object_name=item AND object_kind IN ('table','sequence');
 END LOOP;
END $record$;
REVOKE ALL ON FUNCTION security.record_table_contracts(name,text[]) FROM PUBLIC;
CREATE OR REPLACE FUNCTION security.check_closed_catalogue(expected_class text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $catalogue$
BEGIN
  IF NOT security.check_serving_role(expected_class) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=c.relname
      AND r.object_kind=CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END
    WHERE n.nspname IN ('public','security') AND c.relkind IN ('r','p','S','v','m','f') AND c.relname<>'_prisma_migrations'
      AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.table_contract_digest(c.oid)
        OR r.structure_digest IS DISTINCT FROM security.table_structure_digest(c.oid)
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
-- Attest only the newly introduced structural component for exact existing registered objects.
-- Existing policy/trigger/ACL fingerprints are retained, so unrelated drift is never blessed.
UPDATE security.protected_catalogue r SET structure_digest=security.table_structure_digest(c.oid)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE r.schema_name=n.nspname AND r.object_name=c.relname AND r.object_kind IN ('table','sequence');
SELECT security.record_table_contracts('security',ARRAY['protected_catalogue']);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='table_structure_digest';
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('check_closed_catalogue','record_table_contracts') AND r.schema_name=n.nspname
 AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
