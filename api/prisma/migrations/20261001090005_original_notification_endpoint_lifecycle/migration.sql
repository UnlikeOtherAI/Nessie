CREATE TABLE security.notification_endpoint_writes (
 endpoint_kind text NOT NULL CHECK(endpoint_kind IN ('native','web')),endpoint_id uuid NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,original_scope jsonb NOT NULL,push_generation bigint NOT NULL,
 PRIMARY KEY(endpoint_kind,endpoint_id,backend_pid,full_xid)
);
ALTER TABLE security.notification_endpoint_writes OWNER TO nessie_data_owner;
ALTER TABLE security.notification_endpoint_writes ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_endpoint_writes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_endpoint_writes FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_endpoint_writes','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_endpoint_writes TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_endpoint_writes TO nessie_notification_commit_owner USING(true) WITH CHECK(true);

CREATE FUNCTION security.capture_notification_endpoint_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE kind text;s jsonb:=security.verified_scope();issued bigint;
BEGIN
 kind:=CASE TG_TABLE_NAME WHEN 'device_tokens' THEN 'native' WHEN 'web_push_subscriptions' THEN 'web' END;
 IF TG_TABLE_SCHEMA<>'public' OR kind IS NULL THEN
  RAISE EXCEPTION 'Original notification endpoint ingress refused' USING ERRCODE='42501'; END IF;
 -- Offline fixture/metadata lifecycle writes never pretend to be an interactive registration.
 IF s IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR s->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
  OR s->>'principalId' IS DISTINCT FROM NEW.user_id::text THEN RETURN NEW;END IF;
 SELECT g.push_generation INTO issued FROM security.notification_session_generations g
  WHERE g.session_id=(s->>'authorityRef')::uuid AND g.scope_generation=(s->>'authorityFence')::bigint
   AND g.organization_id=NEW.organization_id AND g.team_id::text=s->>'teamId' AND g.user_id=NEW.user_id
   AND g.subject_version::text=s->>'subjectVersion';
 IF issued IS NULL THEN RETURN NEW;END IF;
 IF kind='native' AND (NEW.inactive_at IS NOT NULL OR NEW.registration_version<>issued) THEN RETURN NEW;END IF;
 INSERT INTO security.notification_endpoint_writes(endpoint_kind,endpoint_id,backend_pid,full_xid,original_scope,push_generation)
 VALUES(kind,NEW.id,pg_backend_pid(),pg_current_xact_id()::text,s,issued)
 ON CONFLICT(endpoint_kind,endpoint_id,backend_pid,full_xid) DO UPDATE SET
  original_scope=EXCLUDED.original_scope,push_generation=EXCLUDED.push_generation;
 RETURN NEW;
END $write$;
ALTER FUNCTION security.capture_notification_endpoint_write() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.capture_notification_endpoint_write() FROM PUBLIC;
CREATE TRIGGER original_notification_endpoint_write AFTER INSERT OR UPDATE ON public.device_tokens
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_endpoint_write();
CREATE TRIGGER original_notification_endpoint_write AFTER INSERT OR UPDATE ON public.web_push_subscriptions
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_endpoint_write();
CREATE FUNCTION security.notification_endpoint_written_here(kind text,target uuid,c jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $written$
BEGIN
 RETURN EXISTS(SELECT 1 FROM security.notification_endpoint_writes w WHERE w.endpoint_kind=kind AND w.endpoint_id=target
  AND w.backend_pid=pg_backend_pid() AND w.full_xid=pg_current_xact_id()::text
  AND w.original_scope->>'authorityKind'='human_session' AND w.original_scope->>'principalKind'='user'
  AND w.original_scope->>'organizationId'=c->>'organizationId' AND w.original_scope->>'teamId'=c->>'teamId'
  AND w.original_scope->>'principalId'=c->>'principalId' AND w.original_scope->>'subjectVersion'=c->>'subjectVersion'
  AND w.original_scope->>'authorityRef'=c->>'authorityRef' AND w.original_scope->>'authorityFence'=c->>'authorityFence'
  AND w.push_generation=security.original_session_push_generation());
END $written$;
ALTER FUNCTION security.notification_endpoint_written_here(text,uuid,jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_endpoint_written_here(text,uuid,jsonb) FROM PUBLIC;
-- Permanent route tombstones prevent an old SID recreating a deleted web UUID.
CREATE TABLE security.notification_route_tombstones (
 endpoint_kind text NOT NULL,route_digest text NOT NULL,push_generation bigint NOT NULL,
 PRIMARY KEY(endpoint_kind,route_digest),CHECK(endpoint_kind IN ('native','web')),
 CHECK(route_digest~'^[0-9a-f]{64}$'),CHECK(push_generation>0)
);
CREATE TABLE security.notification_endpoint_routes (
 endpoint_kind text NOT NULL,endpoint_id uuid NOT NULL,route_digest text NOT NULL,
 organization_id uuid NOT NULL,team_id uuid NOT NULL,user_id uuid NOT NULL,
 session_id uuid NOT NULL,scope_generation bigint NOT NULL,push_generation bigint NOT NULL,
 PRIMARY KEY(endpoint_kind,endpoint_id),CHECK(endpoint_kind IN ('native','web')),
 CHECK(route_digest~'^[0-9a-f]{64}$'),CHECK(push_generation>0)
);
ALTER TABLE security.notification_route_tombstones OWNER TO nessie_data_owner;
ALTER TABLE security.notification_route_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_route_tombstones FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_route_tombstones FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_route_tombstones','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_route_tombstones TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_route_tombstones TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
ALTER TABLE security.notification_endpoint_routes OWNER TO nessie_data_owner;
ALTER TABLE security.notification_endpoint_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_endpoint_routes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_endpoint_routes FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_endpoint_routes','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_endpoint_routes TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_endpoint_routes TO nessie_notification_commit_owner USING(true) WITH CHECK(true);


CREATE FUNCTION security.notification_endpoint_route(kind text,target uuid,org uuid,actor uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $route$
DECLARE result text;
BEGIN
 IF kind='native' THEN
  SELECT encode(public.digest('native:'||d.token,'sha256'),'hex') INTO result FROM public.device_tokens d
   WHERE d.id=target AND d.organization_id=org AND d.user_id=actor FOR UPDATE;
 ELSIF kind='web' THEN
  SELECT encode(public.digest(jsonb_build_array('web',org,actor,w.endpoint)::text,'sha256'),'hex') INTO result
   FROM public.web_push_subscriptions w WHERE w.id=target AND w.organization_id=org AND w.user_id=actor FOR UPDATE;
 ELSE RAISE EXCEPTION 'Original endpoint kind refused' USING ERRCODE='42501'; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'An actual own endpoint is required' USING ERRCODE='42501'; END IF;
 RETURN result;
END $route$;
ALTER FUNCTION security.notification_endpoint_route(text,uuid,uuid,uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_endpoint_route(text,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.notification_bind_route(kind text,target uuid,c jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $bind$
DECLARE route text;issued bigint;tombstone bigint;current_generation bigint;
BEGIN
 issued:=security.original_session_push_generation();
 route:=security.notification_endpoint_route(kind,target,(c->>'organizationId')::uuid,(c->>'principalId')::uuid);
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-route:'||kind||':'||route,0));
 SELECT x.push_generation INTO tombstone FROM security.notification_route_tombstones x
  WHERE x.endpoint_kind=kind AND x.route_digest=route FOR SHARE;
 SELECT x.push_generation INTO current_generation FROM security.notification_endpoint_routes x
  WHERE x.endpoint_kind=kind AND x.route_digest=route ORDER BY x.push_generation DESC LIMIT 1 FOR UPDATE;
 IF issued<=COALESCE(tombstone,0) OR issued<COALESCE(current_generation,0)
  OR (kind='native' AND NOT EXISTS(SELECT 1 FROM public.device_tokens d
  WHERE d.id=target AND d.organization_id::text=c->>'organizationId' AND d.user_id::text=c->>'principalId'
   AND d.inactive_at IS NULL AND d.registration_version=issued)) THEN
  RAISE EXCEPTION 'Original endpoint issuance is stale' USING ERRCODE='42501'; END IF;
 INSERT INTO security.notification_endpoint_routes(endpoint_kind,endpoint_id,route_digest,organization_id,team_id,
  user_id,session_id,scope_generation,push_generation) VALUES(kind,target,route,(c->>'organizationId')::uuid,
  (c->>'teamId')::uuid,(c->>'principalId')::uuid,(c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,issued)
 ON CONFLICT(endpoint_kind,endpoint_id) DO UPDATE SET route_digest=EXCLUDED.route_digest,
  organization_id=EXCLUDED.organization_id,team_id=EXCLUDED.team_id,user_id=EXCLUDED.user_id,
  session_id=EXCLUDED.session_id,scope_generation=EXCLUDED.scope_generation,push_generation=EXCLUDED.push_generation;
 RETURN route;
END $bind$;
ALTER FUNCTION security.notification_bind_route(text,uuid,jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_bind_route(text,uuid,jsonb) FROM PUBLIC;
-- Actual original endpoint registration. No token, family, session or generation selector is accepted.
CREATE TABLE security.notification_endpoint_commits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),endpoint_kind text NOT NULL,endpoint_id uuid NOT NULL,
 selection_generation text NOT NULL,handoff_generation bigint NOT NULL,author_control jsonb NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,expires_at timestamptz NOT NULL,
 operation text NOT NULL CHECK(operation IN ('bind','retire')),push_generation bigint NOT NULL,route_digest text NOT NULL,
 CHECK(endpoint_kind IN ('native','web')),CHECK(selection_generation~'^[0-9a-f]{64}$')
);
ALTER TABLE security.notification_endpoint_commits OWNER TO nessie_data_owner;
ALTER TABLE security.notification_endpoint_commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_endpoint_commits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_endpoint_commits FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_endpoint_commits','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT ON security.notification_endpoint_commits TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_endpoint_commits TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
CREATE FUNCTION security.bind_original_notification_endpoint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $bind$
DECLARE c jsonb;b jsonb;org uuid;team uuid;actor uuid;sid uuid;sg bigint;endpoint uuid;
 family uuid;family_count bigint;prior security.push_registration_bindings;selection text;handoff bigint;route text;
BEGIN
 c:=security.notification_transaction_control(input,'auth_bind_notification_endpoint');
 IF c->>'kind'<>'interactive_session' OR input->>'endpointKind' NOT IN ('native','web')
  OR NOT input ?& ARRAY['endpointKind','endpointId','_controlAssertion']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE k NOT IN ('endpointKind','endpointId','_controlAssertion')) THEN
  RAISE EXCEPTION 'Original endpoint registration refused' USING ERRCODE='42501'; END IF;
 org:=(c->>'organizationId')::uuid;team:=(c->>'teamId')::uuid;actor:=(c->>'principalId')::uuid;
 sid:=(c->>'authorityRef')::uuid;sg:=(c->>'authorityFence')::bigint;endpoint:=(input->>'endpointId')::uuid;
 b:=security.notification_recipient_binding(sid,sg,org,team,actor);
 IF b IS NULL OR b->>'subject_version' IS DISTINCT FROM c->>'subjectVersion'
  OR b->>'external_org_id' IS DISTINCT FROM c->>'externalOrganizationId'
  OR b->>'external_team_id' IS DISTINCT FROM c->>'externalTeamId'
  OR b->>'uoa_subject' IS DISTINCT FROM c->>'uoaSubject' OR b->>'uoa_token_version' IS DISTINCT FROM c->>'uoaTokenVersion' THEN
  RAISE EXCEPTION 'Original endpoint source retired' USING ERRCODE='42501'; END IF;
 IF input->>'endpointKind'='native' THEN
  PERFORM 1 FROM public.device_tokens x WHERE x.id=endpoint AND x.organization_id=org
   AND x.user_id=actor AND x.inactive_at IS NULL FOR UPDATE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions x WHERE x.id=endpoint AND x.organization_id=org
   AND x.user_id=actor FOR UPDATE;
 END IF;
 IF NOT FOUND OR security.notification_endpoint_written_here(input->>'endpointKind',endpoint,c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'A successful original endpoint write is required' USING ERRCODE='42501'; END IF;
 route:=security.notification_bind_route(input->>'endpointKind',endpoint,c);
 SELECT count(DISTINCT x.family_id),min(x.family_id::text)::uuid INTO family_count,family FROM public.refresh_tokens x
  WHERE x.session_id=sid AND x.user_id=actor AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp();
 IF family_count<>1 THEN RAISE EXCEPTION 'The original endpoint family is ambiguous' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.refresh_tokens x WHERE x.family_id=family AND x.user_id=actor AND x.session_id=sid
  AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp() FOR SHARE;
 IF NOT security.local_identity_enabled() THEN
  PERFORM 1 FROM public.uoa_session_credentials u JOIN public.refresh_tokens t ON t.id=u.last_local_token_id
   WHERE u.family_id=family AND u.user_id=actor AND u.subject=c->>'uoaSubject'
    AND u.organization_id=c->>'externalOrganizationId' AND u.team_id=c->>'externalTeamId'
    AND u.token_version::text=c->>'uoaTokenVersion' AND u.refresh_token_expires_at>clock_timestamp()
    AND t.family_id=u.family_id AND t.user_id=actor AND t.session_id=sid AND t.revoked_at IS NULL
    AND t.expires_at>clock_timestamp() FOR SHARE OF u,t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original UOA endpoint family retired' USING ERRCODE='42501'; END IF;
 ELSE
  IF c->>'uoaSubject' IS NOT NULL OR EXISTS(SELECT 1 FROM public.uoa_session_credentials WHERE family_id=family) THEN
   RAISE EXCEPTION 'Local endpoint cannot adopt a UOA family' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT x.* INTO prior FROM security.push_registration_bindings x WHERE x.endpoint_kind=input->>'endpointKind'
  AND x.endpoint_id=endpoint FOR UPDATE;
 selection:=encode(public.gen_random_bytes(32),'hex');handoff:=COALESCE(prior.handoff_generation,-1)+1;
 INSERT INTO security.push_registration_bindings(endpoint_kind,endpoint_id,installation_ref,organization_id,team_id,
  user_id,session_id,scope_generation,family_id,selection_generation,handoff_generation)
 VALUES(input->>'endpointKind',endpoint,input->>'endpointKind'||':'||endpoint,org,team,actor,sid,sg,family,selection,handoff)
 ON CONFLICT(endpoint_kind,endpoint_id) DO UPDATE SET installation_ref=EXCLUDED.installation_ref,
  organization_id=EXCLUDED.organization_id,team_id=EXCLUDED.team_id,user_id=EXCLUDED.user_id,
  session_id=EXCLUDED.session_id,scope_generation=EXCLUDED.scope_generation,family_id=EXCLUDED.family_id,
  selection_generation=EXCLUDED.selection_generation,handoff_generation=EXCLUDED.handoff_generation,revoked_at=NULL;
 INSERT INTO security.notification_endpoint_commits(endpoint_kind,endpoint_id,selection_generation,handoff_generation,
  author_control,backend_pid,full_xid,expires_at,operation,push_generation,route_digest)
 VALUES(input->>'endpointKind',endpoint,selection,handoff,c,pg_backend_pid(),pg_current_xact_id()::text,
  to_timestamp((c->>'expiresAt')::numeric/1000),'bind',security.original_session_push_generation(),route);
 PERFORM security.lock_notification_author_control(c);
 RETURN jsonb_build_object('registered',true,'endpointKind',input->>'endpointKind','endpointId',endpoint,
  'selectionGeneration',selection,'handoffGeneration',handoff::text);
END $bind$;
ALTER FUNCTION security.bind_original_notification_endpoint(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.bind_original_notification_endpoint(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.bind_original_notification_endpoint(jsonb) TO nessie_runtime;

CREATE FUNCTION security.recheck_notification_endpoint_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE r security.push_registration_bindings;b jsonb;route security.notification_endpoint_routes;tombstone bigint;
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original endpoint commit expired' USING ERRCODE='42501'; END IF;
 PERFORM security.lock_notification_author_control(NEW.author_control);
 SELECT x.* INTO r FROM security.push_registration_bindings x WHERE x.endpoint_kind=NEW.endpoint_kind
  AND x.endpoint_id=NEW.endpoint_id AND x.selection_generation=NEW.selection_generation
  AND x.handoff_generation=NEW.handoff_generation FOR SHARE;
 SELECT x.* INTO route FROM security.notification_endpoint_routes x WHERE x.endpoint_kind=NEW.endpoint_kind
  AND x.endpoint_id=NEW.endpoint_id AND x.route_digest=NEW.route_digest FOR SHARE;
 IF r.endpoint_id IS NULL OR route.endpoint_id IS NULL THEN
  RAISE EXCEPTION 'Original endpoint commit changed' USING ERRCODE='42501'; END IF;
 IF NEW.operation='retire' THEN
  SELECT x.push_generation INTO tombstone FROM security.notification_route_tombstones x
   WHERE x.endpoint_kind=NEW.endpoint_kind AND x.route_digest=NEW.route_digest FOR SHARE;
  IF r.revoked_at IS NULL OR tombstone IS DISTINCT FROM NEW.push_generation THEN
   RAISE EXCEPTION 'Original endpoint tombstone changed' USING ERRCODE='42501'; END IF;
  IF NEW.endpoint_kind='native' THEN
   PERFORM 1 FROM public.device_tokens d WHERE d.id=NEW.endpoint_id AND d.organization_id=route.organization_id
    AND d.user_id=route.user_id AND d.inactive_at IS NOT NULL AND d.registration_version=NEW.push_generation FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Original native tombstone changed' USING ERRCODE='42501'; END IF;
  ELSIF EXISTS(SELECT 1 FROM public.web_push_subscriptions w WHERE w.id=NEW.endpoint_id) THEN
   RAISE EXCEPTION 'Original web tombstone changed' USING ERRCODE='42501'; END IF;
  RETURN NULL;
 END IF;
 IF route.session_id IS DISTINCT FROM r.session_id OR route.scope_generation IS DISTINCT FROM r.scope_generation
  OR route.push_generation IS DISTINCT FROM NEW.push_generation OR r.revoked_at IS NOT NULL
  OR security.notification_endpoint_route(NEW.endpoint_kind,NEW.endpoint_id,route.organization_id,route.user_id)
    IS DISTINCT FROM NEW.route_digest THEN
  RAISE EXCEPTION 'Original endpoint route changed' USING ERRCODE='42501'; END IF;
 b:=security.notification_recipient_binding(r.session_id,r.scope_generation,r.organization_id,r.team_id,r.user_id);
 IF NEW.endpoint_kind='native' THEN
  PERFORM 1 FROM public.device_tokens d WHERE d.id=NEW.endpoint_id AND d.organization_id=route.organization_id
   AND d.user_id=route.user_id AND d.inactive_at IS NULL AND d.registration_version=NEW.push_generation FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint issuance changed' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM 1 FROM public.refresh_tokens t WHERE t.family_id=r.family_id AND t.session_id=r.session_id
  AND t.user_id=r.user_id AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint family retired' USING ERRCODE='42501'; END IF;
 IF NOT security.local_identity_enabled() THEN
  PERFORM 1 FROM public.uoa_session_credentials u JOIN public.refresh_tokens t ON t.id=u.last_local_token_id
   WHERE u.family_id=r.family_id AND u.user_id=r.user_id AND u.subject=b->>'uoa_subject'
    AND u.organization_id=b->>'external_org_id' AND u.team_id=b->>'external_team_id'
    AND u.token_version::text=b->>'uoa_token_version' AND u.refresh_token_expires_at>clock_timestamp()
    AND t.family_id=u.family_id AND t.user_id=r.user_id AND t.session_id=r.session_id
    AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp() FOR SHARE OF u,t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint UOA family retired' USING ERRCODE='42501'; END IF;
 ELSIF EXISTS(SELECT 1 FROM public.uoa_session_credentials WHERE family_id=r.family_id) THEN
  RAISE EXCEPTION 'Local endpoint family changed mode' USING ERRCODE='42501';
 END IF;
 IF b IS NULL OR security.notification_endpoint_active(r) IS DISTINCT FROM true OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original endpoint commit retired' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_notification_endpoint_commit() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.recheck_notification_endpoint_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_notification_endpoint_commit AFTER INSERT ON security.notification_endpoint_commits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_notification_endpoint_commit();
-- One globally ordered issuance belongs permanently to one actual original SID/generation.
CREATE TABLE security.notification_session_generations (
 session_id uuid NOT NULL,scope_generation bigint NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 user_id uuid NOT NULL,subject_version bigint NOT NULL,push_generation bigint NOT NULL UNIQUE CHECK(push_generation>0),
 external_org_id text,external_team_id text,uoa_subject text,uoa_token_version bigint,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(session_id,scope_generation),
 CHECK(scope_generation>=0),CHECK((external_org_id IS NULL AND external_team_id IS NULL
  AND uoa_subject IS NULL AND uoa_token_version IS NULL) OR (external_org_id IS NOT NULL
   AND external_team_id IS NOT NULL AND uoa_subject IS NOT NULL AND uoa_token_version>=0))
);
ALTER TABLE security.notification_session_generations OWNER TO nessie_data_owner;
ALTER TABLE security.notification_session_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_session_generations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_session_generations FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_session_generations','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT ON security.notification_session_generations TO nessie_auth_broker_owner;
CREATE POLICY original_notification_metadata_nessie_auth_broker_owner ON security.notification_session_generations TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
GRANT SELECT ON security.notification_session_generations TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_session_generations TO nessie_notification_commit_owner USING(true) WITH CHECK(true);


CREATE FUNCTION security.next_notification_push_generation() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $generation$
DECLARE c jsonb:=security.current_control();result bigint;
BEGIN
 IF c->>'kind' IS DISTINCT FROM 'interactive_session'
  OR c->>'operation' NOT IN ('auth_get_directory_binding','auth_bind_notification_endpoint','auth_retire_notification_endpoint')
  OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original push issuance refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-push-generation',0));
 INSERT INTO public.push_registration_generations(id,value) VALUES(1,1)
  ON CONFLICT(id) DO UPDATE SET value=push_registration_generations.value+1
  WHERE push_registration_generations.value>=0 AND push_registration_generations.value<9223372036854775807
  RETURNING value INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'Original push generation exhausted' USING ERRCODE='42501'; END IF;
 RETURN result;
END $generation$;
ALTER FUNCTION security.next_notification_push_generation() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.next_notification_push_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.next_notification_push_generation() TO nessie_notification_commit_owner;

CREATE FUNCTION security.original_session_push_generation() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $session$
DECLARE c jsonb:=security.current_control();b jsonb;original security.notification_session_generations;result bigint;
BEGIN
 IF c->>'kind' IS DISTINCT FROM 'interactive_session' OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original push session refused' USING ERRCODE='42501'; END IF;
 b:=security.notification_recipient_binding((c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,
  (c->>'organizationId')::uuid,(c->>'teamId')::uuid,(c->>'principalId')::uuid);
 IF b IS NULL OR b->>'subject_version' IS DISTINCT FROM c->>'subjectVersion'
  OR b->>'external_org_id' IS DISTINCT FROM c->>'externalOrganizationId'
  OR b->>'external_team_id' IS DISTINCT FROM c->>'externalTeamId'
  OR b->>'uoa_subject' IS DISTINCT FROM c->>'uoaSubject' OR b->>'uoa_token_version' IS DISTINCT FROM c->>'uoaTokenVersion' THEN
  RAISE EXCEPTION 'Original push session retired' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-session:'||(c->>'authorityRef')||':'||(c->>'authorityFence'),0));
 SELECT x.* INTO original FROM security.notification_session_generations x WHERE x.session_id=(c->>'authorityRef')::uuid
  AND x.scope_generation=(c->>'authorityFence')::bigint;
 IF original.session_id IS NOT NULL THEN
  IF original.organization_id::text IS DISTINCT FROM c->>'organizationId' OR original.team_id::text IS DISTINCT FROM c->>'teamId'
   OR original.user_id::text IS DISTINCT FROM c->>'principalId' OR original.subject_version::text IS DISTINCT FROM c->>'subjectVersion'
   OR original.external_org_id IS DISTINCT FROM c->>'externalOrganizationId'
   OR original.external_team_id IS DISTINCT FROM c->>'externalTeamId' OR original.uoa_subject IS DISTINCT FROM c->>'uoaSubject'
   OR original.uoa_token_version::text IS DISTINCT FROM c->>'uoaTokenVersion' THEN
   RAISE EXCEPTION 'Original push issuance cannot be replaced' USING ERRCODE='42501'; END IF;
  RETURN original.push_generation;
 END IF;
 IF c->>'operation' IS DISTINCT FROM 'auth_get_directory_binding' THEN
  RAISE EXCEPTION 'An original session issuance is required' USING ERRCODE='42501'; END IF;
 result:=security.next_notification_push_generation();
 INSERT INTO security.notification_session_generations(session_id,scope_generation,organization_id,team_id,user_id,
  subject_version,push_generation,external_org_id,external_team_id,uoa_subject,uoa_token_version)
 VALUES((c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,(c->>'organizationId')::uuid,(c->>'teamId')::uuid,
  (c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,result,c->>'externalOrganizationId',c->>'externalTeamId',
  c->>'uoaSubject',(c->>'uoaTokenVersion')::bigint);
 PERFORM security.lock_notification_author_control(c);
 RETURN result;
END $session$;
ALTER FUNCTION security.original_session_push_generation() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.original_session_push_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_session_push_generation() TO nessie_notification_commit_owner;

ALTER FUNCTION security.auth_get_directory_binding(jsonb) RENAME TO auth_directory_before_notification_generation;
REVOKE ALL ON FUNCTION security.auth_directory_before_notification_generation(jsonb) FROM nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_directory_before_notification_generation'
 WHERE schema_name='security' AND object_kind='function' AND object_name='auth_get_directory_binding' AND signature='3802';
CREATE FUNCTION security.auth_get_directory_binding(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $protocol$
DECLARE result jsonb;generation bigint;
BEGIN
 result:=security.auth_directory_before_notification_generation(input);
 IF input->>'purpose' IS DISTINCT FROM 'own_session_protocol' THEN RETURN result; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Original notification protocol refused' USING ERRCODE='42501'; END IF;
 generation:=security.original_session_push_generation();
 RETURN result||jsonb_build_object('pushRegistrationVersion',generation::text);
END $protocol$;
ALTER FUNCTION security.auth_get_directory_binding(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_directory_binding(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_directory_binding(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.retire_original_notification_endpoint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retire$
DECLARE c jsonb;endpoint uuid;prior security.push_registration_bindings;generation bigint;issued bigint;
 selection text;handoff bigint;org uuid;actor uuid;route security.notification_endpoint_routes;actual_route text;actual_version bigint;
BEGIN
 c:=security.notification_transaction_control(input,'auth_retire_notification_endpoint');
 IF c->>'kind'<>'interactive_session' OR input->>'endpointKind' NOT IN ('native','web')
  OR NOT input ?& ARRAY['endpointKind','endpointId','_controlAssertion']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE k NOT IN ('endpointKind','endpointId','_controlAssertion')) THEN
  RAISE EXCEPTION 'Original endpoint retirement refused' USING ERRCODE='42501'; END IF;
 endpoint:=(input->>'endpointId')::uuid;org:=(c->>'organizationId')::uuid;actor:=(c->>'principalId')::uuid;
 issued:=security.original_session_push_generation();
 -- Registration already owns its successful public-row write. Retirement
 -- follows that same public row -> route advisory -> private route -> binding order.
 IF input->>'endpointKind'='native' THEN
  SELECT x.registration_version INTO actual_version FROM public.device_tokens x
   WHERE x.id=endpoint AND x.organization_id=org AND x.user_id=actor AND x.inactive_at IS NULL FOR UPDATE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions x WHERE x.id=endpoint AND x.organization_id=org AND x.user_id=actor FOR UPDATE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint is not current' USING ERRCODE='42501'; END IF;
 actual_route:=security.notification_endpoint_route(input->>'endpointKind',endpoint,org,actor);
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-route:'||(input->>'endpointKind')||':'||actual_route,0));
 SELECT x.* INTO route FROM security.notification_endpoint_routes x WHERE x.endpoint_kind=input->>'endpointKind'
  AND x.endpoint_id=endpoint FOR UPDATE;
 SELECT x.* INTO prior FROM security.push_registration_bindings x WHERE x.endpoint_kind=input->>'endpointKind'
  AND x.endpoint_id=endpoint FOR UPDATE;
 IF prior.endpoint_id IS NULL OR prior.organization_id<>org OR prior.team_id::text IS DISTINCT FROM c->>'teamId'
  OR prior.user_id<>actor OR route.endpoint_id IS NULL OR route.organization_id<>org OR route.user_id<>actor
  OR route.team_id IS DISTINCT FROM prior.team_id OR route.session_id IS DISTINCT FROM prior.session_id
  OR route.scope_generation IS DISTINCT FROM prior.scope_generation THEN
  RAISE EXCEPTION 'An actual own original registration is required' USING ERRCODE='42501'; END IF;
 IF actual_route IS DISTINCT FROM route.route_digest
  OR (input->>'endpointKind'='native' AND actual_version IS DISTINCT FROM route.push_generation) THEN
  RAISE EXCEPTION 'Original endpoint route replaced' USING ERRCODE='42501'; END IF;
 generation:=security.next_notification_push_generation();
 IF generation<=GREATEST(issued,route.push_generation) THEN
  RAISE EXCEPTION 'Original endpoint clock refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.notification_route_tombstones(endpoint_kind,route_digest,push_generation)
 VALUES(input->>'endpointKind',actual_route,generation) ON CONFLICT(endpoint_kind,route_digest)
 DO UPDATE SET push_generation=EXCLUDED.push_generation WHERE notification_route_tombstones.push_generation<EXCLUDED.push_generation;
 IF input->>'endpointKind'='native' THEN
  UPDATE public.device_tokens SET inactive_at=clock_timestamp(),registration_version=generation
   WHERE id=endpoint AND organization_id=org AND user_id=actor AND registration_version=route.push_generation;
 ELSE DELETE FROM public.web_push_subscriptions WHERE id=endpoint AND organization_id=org AND user_id=actor; END IF;
 selection:=encode(public.gen_random_bytes(32),'hex');handoff:=prior.handoff_generation+1;
 UPDATE security.push_registration_bindings SET revoked_at=clock_timestamp(),selection_generation=selection,
  handoff_generation=handoff WHERE endpoint_kind=prior.endpoint_kind AND endpoint_id=prior.endpoint_id;
 INSERT INTO security.notification_endpoint_commits(endpoint_kind,endpoint_id,selection_generation,handoff_generation,
  author_control,backend_pid,full_xid,expires_at,operation,push_generation,route_digest)
 VALUES(input->>'endpointKind',endpoint,selection,handoff,c,pg_backend_pid(),pg_current_xact_id()::text,
  to_timestamp((c->>'expiresAt')::numeric/1000),'retire',generation,actual_route);
 PERFORM security.lock_notification_author_control(c);
 RETURN jsonb_build_object('retired',true,'endpointKind',input->>'endpointKind','endpointId',endpoint,
  'pushRegistrationVersion',generation::text,'selectionGeneration',selection,'handoffGeneration',handoff::text);
END $retire$;
ALTER FUNCTION security.retire_original_notification_endpoint(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.retire_original_notification_endpoint(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.retire_original_notification_endpoint(jsonb) TO nessie_runtime;
GRANT SELECT(token,registration_version),UPDATE(inactive_at,registration_version) ON public.device_tokens TO nessie_notification_commit_owner;
GRANT SELECT(endpoint),DELETE ON public.web_push_subscriptions TO nessie_notification_commit_owner;
CREATE POLICY original_notification_endpoint_native_write ON public.device_tokens FOR UPDATE TO nessie_notification_commit_owner
 USING(organization_id::text=security.verified_scope()->>'organizationId' AND user_id::text=security.verified_scope()->>'principalId')
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId' AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_notification_endpoint_web_retire ON public.web_push_subscriptions FOR DELETE TO nessie_notification_commit_owner
 USING(organization_id::text=security.verified_scope()->>'organizationId' AND user_id::text=security.verified_scope()->>'principalId');
GRANT INSERT,UPDATE ON security.push_registration_bindings TO nessie_notification_commit_owner;
CREATE POLICY original_notification_endpoint_binding_write ON security.push_registration_bindings TO nessie_notification_commit_owner
 USING(true) WITH CHECK(true);
GRANT SELECT,INSERT,UPDATE ON public.push_registration_generations TO nessie_auth_broker_owner;
CREATE POLICY original_notification_native_clock ON public.push_registration_generations TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation' IN ('auth_get_directory_binding','auth_bind_notification_endpoint','auth_retire_notification_endpoint'))
 WITH CHECK(security.current_control()->>'operation' IN ('auth_get_directory_binding','auth_bind_notification_endpoint','auth_retire_notification_endpoint'));
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('auth_get_directory_binding','bind_original_notification_endpoint','capture_notification_endpoint_write','next_notification_push_generation','notification_bind_route','notification_endpoint_route','notification_endpoint_written_here','original_session_push_generation','recheck_notification_endpoint_commit','retire_original_notification_endpoint') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('auth_directory_before_notification_generation','lock_notification_author_control','notification_recipient_binding') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['notification_endpoint_commits','notification_endpoint_routes','notification_endpoint_writes','notification_route_tombstones','notification_session_generations','push_registration_bindings']);
SELECT security.record_table_contracts('public',ARRAY['device_tokens','push_registration_generations','web_push_subscriptions']);
