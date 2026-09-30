ALTER TABLE public.mcp_catalog_entries ADD COLUMN api_key_configuration_valid boolean NOT NULL DEFAULT false;
CREATE FUNCTION security.capture_mcp_private_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE s jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
  RAISE EXCEPTION 'Original MCP owner is immutable' USING ERRCODE='23514'; END IF;
 IF NEW.visibility='private' OR NEW.status<>'published' THEN
  s:=security.verified_scope();
  IF s->>'principalKind' IS DISTINCT FROM 'user' OR NEW.owner_user_id::text IS DISTINCT FROM s->>'principalId' THEN
   RAISE EXCEPTION 'Private MCP owner refused' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.api_key_configuration_valid:=COALESCE(NEW.auth_method='api_key' AND jsonb_typeof(NEW.auth_config)='object'
  AND NEW.auth_config->>'method'='api_key' AND jsonb_typeof(NEW.auth_config->'headerName')='string'
  AND length(NEW.auth_config->>'headerName')>0 AND jsonb_typeof(NEW.auth_config->'valuePrefix')='string',false);
 RETURN NEW;
END $owner$;
REVOKE ALL ON FUNCTION security.capture_mcp_private_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_private_owner() TO nessie_runtime;
CREATE TRIGGER isolation_020_private_mcp_owner BEFORE INSERT OR UPDATE ON public.mcp_catalog_entries
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_private_owner();
CREATE POLICY mcp_original_owner ON public.mcp_catalog_entries AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING((visibility='public' AND status='published') OR (security.verified_scope()->>'principalKind'='user'
  AND owner_user_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK((visibility='public' AND status='published') OR (security.verified_scope()->>'principalKind'='user'
  AND owner_user_id::text=security.verified_scope()->>'principalId'));
CREATE POLICY mcp_original_owner ON public.mcp_server_instances AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(scope_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND scope_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK(scope_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND scope_id::text=security.verified_scope()->>'principalId'));
CREATE POLICY mcp_original_owner ON public.mcp_server_credential_overrides AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(principal_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND principal_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK(principal_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND principal_id::text=security.verified_scope()->>'principalId'));
GRANT SELECT(visibility,status,owner_user_id) ON public.mcp_catalog_entries TO nessie_reference_guard_owner;
GRANT SELECT(scope_type,scope_id) ON public.mcp_server_instances TO nessie_reference_guard_owner;
