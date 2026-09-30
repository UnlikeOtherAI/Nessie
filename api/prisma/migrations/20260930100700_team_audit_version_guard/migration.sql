-- Historical bytes are never rewritten. New serving appends use exact-team v2 only.
CREATE FUNCTION security.guard_audit_version() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,security AS $audit$
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP<>'INSERT' OR NEW.chain_version<>2 OR NEW.team_id IS DISTINCT FROM NEW.owning_team_id
   OR NEW.chain_anchor_digest IS DISTINCT FROM security.audit_v2_anchor()
   OR NEW.entry_hash IS NULL OR NEW.entry_hash !~ '^[0-9a-f]{64}$'
   OR (NEW.prev_hash IS NOT NULL AND NEW.prev_hash !~ '^[0-9a-f]{64}$') THEN
  RAISE EXCEPTION 'Only immutable exact-team v2 audit appends are allowed' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $audit$;
REVOKE ALL ON FUNCTION security.guard_audit_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_audit_version() TO nessie_runtime;
CREATE TRIGGER isolation_001_audit BEFORE INSERT OR UPDATE OR DELETE ON public.audit_logs FOR EACH ROW
 EXECUTE FUNCTION security.guard_audit_version();
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname='guard_audit_version';
SELECT security.record_table_contracts('public',ARRAY['audit_logs']);
