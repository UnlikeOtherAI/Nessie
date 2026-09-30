-- A refresh owns one exact encrypted pointer for thirty database-clock seconds.
-- Existing original human, placement and real-Team RLS remain unchanged.
ALTER TABLE public.mcp_oauth_secret ADD COLUMN refresh_fence uuid;
ALTER TABLE public.mcp_oauth_secret ADD COLUMN refresh_expires_at timestamp(3);
ALTER TABLE public.mcp_oauth_secret ADD CONSTRAINT iso36_refresh_lease_pair CHECK
 ((refresh_fence IS NULL)=(refresh_expires_at IS NULL));

CREATE FUNCTION security.guard_mcp_refresh_lease() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $lease$
DECLARE pointer_changed boolean;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.refresh_fence IS NOT NULL OR NEW.refresh_expires_at IS NOT NULL THEN
   RAISE EXCEPTION 'MCP refresh lease ingress refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 pointer_changed:=NEW.ciphertext IS DISTINCT FROM OLD.ciphertext
  OR NEW.iv IS DISTINCT FROM OLD.iv OR NEW.auth_tag IS DISTINCT FROM OLD.auth_tag;
 IF NEW.refresh_fence IS DISTINCT FROM OLD.refresh_fence THEN
  IF NEW.refresh_fence IS NOT NULL THEN
   IF pointer_changed OR NEW.refresh_expires_at IS NOT NULL OR
    (OLD.refresh_fence IS NOT NULL AND OLD.refresh_expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'MCP refresh lease claim refused' USING ERRCODE='40001';
   END IF;
   NEW.refresh_expires_at:=clock_timestamp()+interval '30 seconds';
  ELSE
   IF NEW.refresh_expires_at IS NOT NULL OR (pointer_changed AND
    (OLD.refresh_expires_at IS NULL OR OLD.refresh_expires_at<=clock_timestamp())) THEN
    RAISE EXCEPTION 'MCP refresh lease completion refused' USING ERRCODE='40001';
   END IF;
  END IF;
 ELSIF NEW.refresh_expires_at IS DISTINCT FROM OLD.refresh_expires_at THEN
  RAISE EXCEPTION 'MCP refresh lease clock is immutable' USING ERRCODE='23514';
 ELSIF pointer_changed THEN
  -- An authorized replacement retires the pending provider result. It cannot
  -- leave an old refresh alive on a successor encrypted credential.
  NEW.refresh_fence:=NULL; NEW.refresh_expires_at:=NULL;
 END IF;
 RETURN NEW;
END $lease$;
REVOKE ALL ON FUNCTION security.guard_mcp_refresh_lease() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_mcp_refresh_lease() TO nessie_runtime;
CREATE TRIGGER isolation_030_mcp_refresh_lease BEFORE INSERT OR UPDATE ON public.mcp_oauth_secret
 FOR EACH ROW EXECUTE FUNCTION security.guard_mcp_refresh_lease();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='guard_mcp_refresh_lease';
SELECT security.record_table_contracts('public',ARRAY['mcp_oauth_secret']);
