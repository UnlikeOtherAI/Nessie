ALTER TABLE public.mcp_oauth_secret ADD COLUMN owner_user_id uuid, ADD COLUMN credential_audience text,
 ADD COLUMN credential_placement_id uuid;
ALTER TABLE public.mcp_oauth_clients ADD COLUMN registration_metadata_safe boolean NOT NULL DEFAULT false;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_clients',jsonb_build_object('id',id),'MCP_REGISTRATION_METADATA_UNPROVEN'
 FROM public.mcp_oauth_clients WHERE isolation_state='active';
ALTER TABLE public.mcp_oauth_secret ADD CONSTRAINT iso34_secret_audience CHECK(isolation_state<>'active'
 OR (owner_user_id IS NOT NULL AND ((credential_audience='private' AND credential_placement_id IS NULL)
 OR (credential_audience IN ('mcp_api_key','mcp_team_client','hubspot') AND credential_placement_id IS NOT NULL)))) NOT VALID;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_secret',jsonb_build_object('ref',ref),'MCP_ORIGINAL_MINT_UNPROVEN'
 FROM public.mcp_oauth_secret WHERE isolation_state='active' AND owner_user_id IS NULL;
CREATE FUNCTION security.capture_mcp_secret_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $secret$
DECLARE s jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id OR
   ((NEW.credential_audience IS DISTINCT FROM OLD.credential_audience
     OR NEW.credential_placement_id IS DISTINCT FROM OLD.credential_placement_id)
    AND current_user<>'nessie_auth_broker_owner') THEN
   RAISE EXCEPTION 'Original secret audience is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 s:=security.verified_scope();
 IF s IS NULL OR s->>'principalKind'<>'user' OR (NEW.owner_user_id IS NOT NULL
  AND NEW.owner_user_id::text<>s->>'principalId') OR NEW.credential_placement_id IS NOT NULL
  OR (NEW.credential_audience IS NOT NULL AND NEW.credential_audience<>'private') THEN
  RAISE EXCEPTION 'Original secret mint refused' USING ERRCODE='23514'; END IF;
 NEW.owner_user_id:=(s->>'principalId')::uuid; NEW.credential_audience:='private'; RETURN NEW;
END $secret$;
REVOKE ALL ON FUNCTION security.capture_mcp_secret_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_secret_owner() TO nessie_runtime;
CREATE TRIGGER isolation_020_original_secret_owner BEFORE INSERT OR UPDATE ON public.mcp_oauth_secret
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_secret_owner();
CREATE FUNCTION security.mcp_secret_visible(target_ref text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $secret$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_secret t CROSS JOIN original WHERE t.ref=target_ref
  AND t.isolation_state='active' AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND ((s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')
   OR (t.credential_audience='mcp_api_key' AND EXISTS(SELECT 1 FROM public.mcp_server_instances i
    JOIN public.mcp_catalog_entries c ON c.id=i.catalog_entry_id WHERE i.id=t.credential_placement_id
     AND i.credential_ref=t.ref AND i.scope_type NOT IN ('user','system') AND i.isolation_state='active'
     AND i.organization_id=t.organization_id AND i.team_id=t.team_id AND c.api_key_configuration_valid
     AND c.isolation_state='active' AND security.private_pa_mcp_server_instances_visible(i.id)))
   OR (t.credential_audience='mcp_team_client' AND EXISTS(SELECT 1 FROM public.mcp_oauth_clients c
    WHERE c.id=t.credential_placement_id AND c.client_secret_ref=t.ref AND c.data_kind='TEAM_CLIENT'
     AND c.isolation_state='active' AND c.registration_metadata_safe
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id))
   OR (t.credential_audience='hubspot' AND EXISTS(SELECT 1 FROM public.hubspot_sync_connections c
    WHERE c.id=t.credential_placement_id AND c.connection_ref=t.ref AND c.isolation_state='active'
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id)))),false)
$secret$;
ALTER FUNCTION security.mcp_secret_visible(text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_secret_visible(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_secret_visible(text) TO nessie_runtime,nessie_reference_guard_owner;
GRANT SELECT(ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id)
 ON public.mcp_oauth_secret TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,catalog_entry_id,scope_type,scope_id,credential_ref)
 ON public.mcp_server_instances TO nessie_reference_guard_owner;
GRANT SELECT(id,api_key_configuration_valid) ON public.mcp_catalog_entries TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,client_secret_ref,registration_metadata_safe)
 ON public.mcp_oauth_clients TO nessie_reference_guard_owner;
CREATE POLICY mcp_secret_metadata ON public.mcp_oauth_secret TO nessie_reference_guard_owner USING(true);
CREATE POLICY mcp_client_metadata ON public.mcp_oauth_clients TO nessie_reference_guard_owner USING(true);
CREATE POLICY mcp_original_owner ON public.mcp_oauth_secret AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING((security.verified_scope()->>'principalKind'='user'
 AND owner_user_id::text=security.verified_scope()->>'principalId') OR security.mcp_secret_visible(ref)) WITH CHECK((security.verified_scope()->>'principalKind'='user'
 AND owner_user_id::text=security.verified_scope()->>'principalId') OR security.mcp_secret_visible(ref));

-- The signed AUTH frame, live original session, fresh role, immutable mint owner,
-- and exact approved placement are all required. No secret bytes are granted.
GRANT SELECT(ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id)
 ON public.mcp_oauth_secret TO nessie_auth_broker_owner;
GRANT UPDATE(credential_audience,credential_placement_id) ON public.mcp_oauth_secret TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,catalog_entry_id,scope_type,scope_id,credential_ref)
 ON public.mcp_server_instances TO nessie_auth_broker_owner;
GRANT SELECT(id,isolation_state,organization_id,team_id,data_kind,api_key_configuration_valid,visibility,status)
 ON public.mcp_catalog_entries TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,client_secret_ref,registration_metadata_safe)
 ON public.mcp_oauth_clients TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,connection_ref)
 ON public.hubspot_sync_connections TO nessie_auth_broker_owner;
CREATE POLICY mcp_publication_metadata ON public.mcp_oauth_secret TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
CREATE POLICY mcp_publication_metadata ON public.mcp_server_instances TO nessie_auth_broker_owner USING(true);
CREATE POLICY mcp_publication_metadata ON public.mcp_catalog_entries TO nessie_auth_broker_owner USING(true);
CREATE POLICY mcp_publication_metadata ON public.mcp_oauth_clients TO nessie_auth_broker_owner USING(true);
CREATE POLICY mcp_publication_metadata ON public.hubspot_sync_connections TO nessie_auth_broker_owner USING(true);

CREATE FUNCTION security.mcp_api_key_catalog_valid(target_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $catalog$
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=target_id
  AND c.isolation_state='active' AND c.api_key_configuration_valid
  AND security.private_pa_mcp_catalog_entries_visible(c.id)),false)
$catalog$;
ALTER FUNCTION security.mcp_api_key_catalog_valid(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_api_key_catalog_valid(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_api_key_catalog_valid(uuid) TO nessie_runtime;

CREATE FUNCTION security.mcp_credential_reference_allowed(target_ref text,personal boolean,target_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $placement$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_secret t CROSS JOIN original WHERE t.ref=target_ref
  AND t.isolation_state='active' AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND ((t.credential_audience='private' AND s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')
    OR (NOT personal AND t.credential_placement_id=target_id AND security.mcp_secret_visible(t.ref)))),false)
$placement$;
ALTER FUNCTION security.mcp_credential_reference_allowed(text,boolean,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_credential_reference_allowed(text,boolean,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_credential_reference_allowed(text,boolean,uuid) TO nessie_runtime;
CREATE FUNCTION security.capture_mcp_credential_placement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $placement$
DECLARE personal boolean; allowed boolean; r text; target_id uuid; k text; v jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='mcp_server_instances' THEN
  IF TG_OP='UPDATE' AND (NEW.scope_type IS DISTINCT FROM OLD.scope_type OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
    OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id) THEN
   RAISE EXCEPTION 'Original MCP placement is immutable' USING ERRCODE='23514'; END IF;
  personal:=NEW.scope_type='user'; r:=NEW.credential_ref; target_id:=NEW.id;
  IF r IS NULL THEN RETURN NEW; END IF;
  allowed:=security.mcp_api_key_catalog_valid(NEW.catalog_entry_id);
  IF NOT personal AND NOT COALESCE(allowed,false) THEN
   RAISE EXCEPTION 'Shared personal credential refused' USING ERRCODE='23514'; END IF;
  -- The two fixed operator names resolve outside the encrypted store. They are
  -- allowed solely for an already attested public descriptor, never a Team draft.
  IF r IN ('DEEPSIGNAL_MCP_APP_KEY','LEDGER_PROXY_TOKEN') AND NOT personal AND EXISTS(
   SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=NEW.catalog_entry_id AND c.team_id IS NULL
    AND c.data_kind='PLATFORM_DESCRIPTOR' AND c.control_provenance_digest ~ '^[0-9a-f]{64}$'
    AND c.visibility='public' AND c.status='published') THEN RETURN NEW; END IF;
 ELSIF TG_TABLE_NAME='mcp_server_credential_overrides' THEN
  IF TG_OP='UPDATE' AND (NEW.instance_id IS DISTINCT FROM OLD.instance_id OR NEW.principal_type IS DISTINCT FROM OLD.principal_type
    OR NEW.principal_id IS DISTINCT FROM OLD.principal_id) THEN
   RAISE EXCEPTION 'Original MCP principal is immutable' USING ERRCODE='23514'; END IF;
  personal:=NEW.principal_type='user'; r:=NEW.credential_ref; target_id:=NEW.instance_id;
  SELECT security.mcp_api_key_catalog_valid(i.catalog_entry_id) INTO allowed FROM public.mcp_server_instances i WHERE i.id=NEW.instance_id;
  IF NOT personal AND NOT COALESCE(allowed,false) THEN
   RAISE EXCEPTION 'Shared personal credential refused' USING ERRCODE='23514'; END IF;
 ELSE
  IF jsonb_typeof(NEW.metadata) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'Closed registration metadata required' USING ERRCODE='23514'; END IF;
  FOR k,v IN SELECT key,value FROM jsonb_each(NEW.metadata) LOOP
   IF (CASE
    WHEN k IN ('client_id','client_name','token_endpoint_auth_method','scope') THEN jsonb_typeof(v)<>'string'
    WHEN k IN ('client_id_issued_at','client_secret_expires_at') THEN
     CASE WHEN jsonb_typeof(v)='number' THEN v::text::numeric<0 OR trunc(v::text::numeric)<>v::text::numeric ELSE true END
    WHEN k IN ('redirect_uris','grant_types','response_types') THEN
     CASE WHEN jsonb_typeof(v)='array' THEN EXISTS(SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e)<>'string') ELSE true END
    ELSE true END) THEN
    RAISE EXCEPTION 'Closed registration metadata refused' USING ERRCODE='23514'; END IF;
  END LOOP;
  IF NEW.metadata ? 'client_id' AND NEW.metadata->>'client_id' IS DISTINCT FROM NEW.client_id THEN
   RAISE EXCEPTION 'Original registered client refused' USING ERRCODE='23514'; END IF;
  NEW.registration_metadata_safe:=true;
  personal:=false; r:=NEW.client_secret_ref; target_id:=NEW.id; IF r IS NULL THEN RETURN NEW; END IF;
 END IF;
 IF NOT security.mcp_credential_reference_allowed(r,personal,target_id) THEN
  RAISE EXCEPTION 'Original credential reference refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $placement$;
REVOKE ALL ON FUNCTION security.capture_mcp_credential_placement() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_credential_placement() TO nessie_runtime;
CREATE TRIGGER isolation_020_original_credential BEFORE INSERT OR UPDATE ON public.mcp_server_instances
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_placement();
CREATE TRIGGER isolation_020_original_credential BEFORE INSERT OR UPDATE ON public.mcp_server_credential_overrides
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_placement();
CREATE TRIGGER isolation_020_original_credential BEFORE INSERT OR UPDATE ON public.mcp_oauth_clients
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_placement();
CREATE POLICY mcp_registration_metadata_safe ON public.mcp_oauth_clients AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(registration_metadata_safe) WITH CHECK(registration_metadata_safe);
