ALTER TABLE public.mcp_oauth_states ADD COLUMN actor_id uuid, ADD COLUMN instance_id uuid,
 ADD COLUMN original_session_id uuid, ADD COLUMN original_scope_generation bigint, ADD COLUMN original_subject_version bigint,
 ADD COLUMN client_secret_ref text;
ALTER TABLE public.mcp_oauth_states ADD CONSTRAINT iso34_original_oauth_pair CHECK(isolation_state<>'active'
 OR (actor_id IS NOT NULL AND instance_id IS NOT NULL AND original_session_id IS NOT NULL
 AND original_scope_generation IS NOT NULL AND original_subject_version IS NOT NULL
 AND original_scope_generation>=0 AND original_subject_version>=0)) NOT VALID;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_states',jsonb_build_object('tokenDigest',encode(public.digest(token,'sha256'),'hex')),
  'MCP_ORIGINAL_STATE_UNPROVEN' FROM public.mcp_oauth_states WHERE isolation_state='active' AND original_session_id IS NULL;
CREATE FUNCTION security.capture_mcp_oauth_original() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $state$
DECLARE s jsonb:=security.verified_scope(); k text; a jsonb; p jsonb:=NEW.payload;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.payload IS DISTINCT FROM OLD.payload OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
   OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.instance_id IS DISTINCT FROM OLD.instance_id
   OR NEW.original_session_id IS DISTINCT FROM OLD.original_session_id
   OR NEW.original_scope_generation IS DISTINCT FROM OLD.original_scope_generation
   OR NEW.original_subject_version IS DISTINCT FROM OLD.original_subject_version
   OR NEW.client_secret_ref IS DISTINCT FROM OLD.client_secret_ref THEN
   RAISE EXCEPTION 'Original OAuth state is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF s IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR jsonb_typeof(p)<>'object' OR jsonb_typeof(p->'originalAuthority')<>'object'
  OR p->>'actorId' IS DISTINCT FROM s->>'principalId' OR p->>'organizationId' IS DISTINCT FROM s->>'organizationId'
  OR p->>'teamId' IS DISTINCT FROM s->>'teamId' OR COALESCE(p->>'mode','') NOT IN ('static','dynamic')
  OR jsonb_typeof(p->'redirectUri') IS DISTINCT FROM 'string' OR length(p->>'redirectUri')=0
  OR jsonb_typeof(p->'codeVerifier') IS DISTINCT FROM 'string' OR length(p->>'codeVerifier')=0
  OR NEW.expires_at<=statement_timestamp() OR NEW.expires_at>statement_timestamp()+interval '10 minutes' THEN
  RAISE EXCEPTION 'Original OAuth state refused' USING ERRCODE='23514'; END IF;
 FOR k IN SELECT jsonb_object_keys(p) LOOP
  IF k NOT IN ('instanceId','organizationId','teamId','actorId','originalAuthority','mode','redirectUri','codeVerifier',
   'clientId','clientSecretRef','tokenEndpoint','resource','transportUrl') THEN
   RAISE EXCEPTION 'Unknown OAuth state shape' USING ERRCODE='23514'; END IF;
 END LOOP;
 a:=p->'originalAuthority';
 IF a IS DISTINCT FROM jsonb_build_object('kind','human_session','ref',s->>'authorityRef',
   'fence',s->>'authorityFence','subjectVersion',s->>'subjectVersion') THEN
  RAISE EXCEPTION 'Original OAuth authority refused' USING ERRCODE='23514'; END IF;
 FOR k IN SELECT jsonb_object_keys(p) LOOP
  IF k<>'originalAuthority' AND jsonb_typeof(p->k) IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'OAuth state field refused' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF p->>'mode'='dynamic' AND (COALESCE(p->>'clientId','')='' OR COALESCE(p->>'tokenEndpoint','')='') THEN
  RAISE EXCEPTION 'Dynamic OAuth state refused' USING ERRCODE='23514'; END IF;
 IF (NEW.actor_id IS NOT NULL AND NEW.actor_id::text<>s->>'principalId')
  OR (NEW.instance_id IS NOT NULL AND NEW.instance_id::text IS DISTINCT FROM p->>'instanceId')
  OR (NEW.original_session_id IS NOT NULL AND NEW.original_session_id::text<>s->>'authorityRef')
  OR (NEW.original_scope_generation IS NOT NULL AND NEW.original_scope_generation::text<>s->>'authorityFence')
  OR (NEW.original_subject_version IS NOT NULL AND NEW.original_subject_version::text<>s->>'subjectVersion')
  OR (NEW.client_secret_ref IS NOT NULL AND NEW.client_secret_ref IS DISTINCT FROM p->>'clientSecretRef')
  OR NOT security.private_pa_mcp_server_instances_visible((p->>'instanceId')::uuid) THEN
  RAISE EXCEPTION 'Original OAuth target refused' USING ERRCODE='23514'; END IF;
 NEW.actor_id:=(s->>'principalId')::uuid; NEW.instance_id:=(p->>'instanceId')::uuid;
 NEW.original_session_id:=(s->>'authorityRef')::uuid;
 NEW.original_scope_generation:=(s->>'authorityFence')::bigint;
 NEW.original_subject_version:=(s->>'subjectVersion')::bigint;
 NEW.client_secret_ref:=p->>'clientSecretRef';
 IF NEW.client_secret_ref IS NOT NULL AND NOT security.mcp_secret_visible(NEW.client_secret_ref) THEN
  RAISE EXCEPTION 'Original OAuth client refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $state$;
REVOKE ALL ON FUNCTION security.capture_mcp_oauth_original() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_oauth_original() TO nessie_runtime;
CREATE TRIGGER isolation_020_original_oauth_state BEFORE INSERT OR UPDATE ON public.mcp_oauth_states
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_oauth_original();
CREATE FUNCTION security.mcp_oauth_original_visible(target_token text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $state$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_states t CROSS JOIN original WHERE t.token=target_token
  AND t.isolation_state='active' AND t.expires_at>statement_timestamp() AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND s->>'principalKind'='user' AND s->>'authorityKind'='human_session'
  AND t.actor_id::text=s->>'principalId' AND t.original_session_id::text=s->>'authorityRef'
  AND t.original_scope_generation::text=s->>'authorityFence' AND t.original_subject_version::text=s->>'subjectVersion'
  AND security.private_pa_mcp_server_instances_visible(t.instance_id)),false)
$state$;
ALTER FUNCTION security.mcp_oauth_original_visible(text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_oauth_original_visible(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_oauth_original_visible(text) TO nessie_runtime;
GRANT SELECT(token,organization_id,team_id,isolation_state,actor_id,instance_id,original_session_id,
 original_scope_generation,original_subject_version,expires_at,client_secret_ref) ON public.mcp_oauth_states
 TO nessie_reference_guard_owner;
CREATE POLICY mcp_oauth_metadata ON public.mcp_oauth_states TO nessie_reference_guard_owner USING(true);
CREATE POLICY mcp_original_owner ON public.mcp_oauth_states AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user' AND security.verified_scope()->>'authorityKind'='human_session'
  AND actor_id::text=security.verified_scope()->>'principalId'
  AND original_session_id::text=security.verified_scope()->>'authorityRef'
  AND original_scope_generation::text=security.verified_scope()->>'authorityFence'
  AND original_subject_version::text=security.verified_scope()->>'subjectVersion'
  AND expires_at>statement_timestamp() AND security.private_pa_mcp_server_instances_visible(instance_id)) WITH CHECK(security.verified_scope()->>'principalKind'='user' AND security.verified_scope()->>'authorityKind'='human_session'
  AND actor_id::text=security.verified_scope()->>'principalId'
  AND original_session_id::text=security.verified_scope()->>'authorityRef'
  AND original_scope_generation::text=security.verified_scope()->>'authorityFence'
  AND original_subject_version::text=security.verified_scope()->>'subjectVersion'
  AND expires_at>statement_timestamp() AND security.private_pa_mcp_server_instances_visible(instance_id));
ALTER TABLE public.mcp_oauth_states ADD CONSTRAINT iso34_oauth_instance_exists FOREIGN KEY(instance_id)
 REFERENCES public.mcp_server_instances(id) DEFERRABLE INITIALLY DEFERRED;
