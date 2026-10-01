-- Actual original endpoint registration. No token, family, session or generation selector is accepted.
CREATE TABLE security.notification_endpoint_commits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),endpoint_kind text NOT NULL,endpoint_id uuid NOT NULL,
 selection_generation text NOT NULL,handoff_generation bigint NOT NULL,author_control jsonb NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,expires_at timestamptz NOT NULL,
 operation text NOT NULL CHECK(operation IN ('bind','retire')),push_generation bigint NOT NULL,route_digest text NOT NULL,
 CHECK(endpoint_kind IN ('native','web')),CHECK(selection_generation~'^[0-9a-f]{64}$')
);
CREATE TABLE security.local_notification_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fence text NOT NULL DEFAULT encode(public.gen_random_bytes(32),'hex'),
 request_control jsonb NOT NULL,user_id uuid NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 session_id uuid NOT NULL,scope_generation bigint NOT NULL,subject_version bigint NOT NULL,
 family_id uuid NOT NULL,local_token_id uuid NOT NULL,endpoint_kind text NOT NULL,endpoint_id uuid NOT NULL,
 selection_generation text NOT NULL,handoff_generation bigint NOT NULL,
 organization_role text NOT NULL,team_role text,expires_at timestamptz NOT NULL,
 execution_origin_claim_id uuid REFERENCES security.notification_execution_origins(claim_id),
 CHECK(fence~'^[0-9a-f]{64}$'),CHECK(selection_generation~'^[0-9a-f]{64}$'),CHECK(endpoint_kind IN ('native','web'))
);
CREATE TABLE security.local_notification_commits (
 receipt_id uuid PRIMARY KEY REFERENCES security.local_notification_receipts(id),receipt_fence text NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,expires_at timestamptz NOT NULL,
 CHECK(receipt_fence~'^[0-9a-f]{64}$')
);
CREATE TABLE security.notification_local_role_reads (
 backend_pid integer NOT NULL,full_xid text NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 user_id uuid NOT NULL,session_id uuid NOT NULL,scope_generation bigint NOT NULL,
 PRIMARY KEY(backend_pid,full_xid,user_id,team_id)
);
-- @ENDPOINT_TABLES@

CREATE FUNCTION security.notification_recipient_binding(sid uuid,sg bigint,org uuid,team uuid,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $binding$
DECLARE b security.session_authority_bindings;roles record;
BEGIN
 IF NOT security.local_identity_enabled() THEN
  RETURN security.auth_recipient_session_binding(sid,sg,org,team,actor);
 END IF;
 SELECT x.* INTO b FROM security.session_authority_bindings x JOIN public.auth_sessions a ON a.id=x.session_id
  JOIN public.users u ON u.id=x.principal_id
 WHERE x.session_id=sid AND x.scope_generation=sg AND x.organization_id=org AND x.team_id=team AND x.principal_id=actor
  AND x.external_org_id IS NULL AND x.external_team_id IS NULL AND x.uoa_subject IS NULL AND x.uoa_token_version IS NULL
  AND a.user_id=x.principal_id AND a.revoked_at IS NULL AND a.scope_generation=x.scope_generation
  AND a.selected_organization_id=x.organization_id AND a.selected_team_id=x.team_id
  AND u.token_version=x.subject_version AND u.uoa_sub IS NULL
  AND x.expires_at>clock_timestamp() FOR SHARE OF x,a,u;
 IF b.session_id IS NULL THEN RETURN NULL; END IF;
 INSERT INTO security.notification_local_role_reads(backend_pid,full_xid,organization_id,team_id,user_id,
  session_id,scope_generation) VALUES(pg_backend_pid(),pg_current_xact_id()::text,org,team,actor,sid,sg)
 ON CONFLICT(backend_pid,full_xid,user_id,team_id) DO NOTHING;
 PERFORM 1 FROM public.organizations o JOIN public.teams t ON t.organization_id=o.id
  WHERE o.id=org AND t.id=team AND o.external_org_id IS NULL
   AND t.external_org_id IS NULL AND t.external_team_id IS NULL AND NOT t.system_managed FOR SHARE OF o,t;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT om.role::text AS org_role,tm.role::text AS team_role INTO roles FROM public.organization_members om
  JOIN public.team_members tm ON tm.team_id=team AND tm.user_id=om.user_id
 WHERE om.organization_id=org AND om.user_id=actor AND om.deactivated_at IS NULL
  FOR SHARE OF om,tm;
 IF roles.org_role IS NULL THEN RETURN NULL; END IF;
 RETURN to_jsonb(b)||jsonb_build_object('localOrganizationRole',roles.org_role,'localTeamRole',roles.team_role);
END $binding$;
ALTER FUNCTION security.notification_recipient_binding(uuid,bigint,uuid,uuid,uuid) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.notification_recipient_binding(uuid,bigint,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_recipient_binding(uuid,bigint,uuid,uuid,uuid)
 TO nessie_notification_commit_owner,nessie_auth_broker_owner;

CREATE FUNCTION security.notification_endpoint_active(r security.push_registration_bindings) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $endpoint$
BEGIN
 IF r.endpoint_id IS NULL OR r.revoked_at IS NOT NULL THEN RETURN false; END IF;
 IF r.endpoint_kind='native' THEN
  PERFORM 1 FROM public.device_tokens x WHERE x.id=r.endpoint_id AND x.organization_id=r.organization_id
   AND x.user_id=r.user_id AND x.inactive_at IS NULL FOR SHARE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions x WHERE x.id=r.endpoint_id AND x.organization_id=r.organization_id
   AND x.user_id=r.user_id FOR SHARE;
 END IF;
 RETURN FOUND;
END $endpoint$;
ALTER FUNCTION security.notification_endpoint_active(security.push_registration_bindings) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_endpoint_active(security.push_registration_bindings) FROM PUBLIC;

CREATE FUNCTION security.lock_notification_intent_registration(n security.notification_intents) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $registration$
DECLARE r security.push_registration_bindings;b jsonb;expiry timestamptz;
BEGIN
 -- Match registration and retirement: the actual public endpoint is locked
 -- before its private binding. No old endpoint or successor is followed.
 IF n.endpoint_kind='native' THEN
  PERFORM 1 FROM public.device_tokens d WHERE d.id=n.endpoint_id AND d.organization_id=n.organization_id
   AND d.user_id=n.recipient_user_id AND d.inactive_at IS NULL FOR SHARE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions d WHERE d.id=n.endpoint_id AND d.organization_id=n.organization_id
   AND d.user_id=n.recipient_user_id FOR SHARE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original notification endpoint retired' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO r FROM security.push_registration_bindings x WHERE x.endpoint_kind=n.endpoint_kind
  AND x.endpoint_id=n.endpoint_id FOR SHARE;
 b:=security.notification_recipient_binding(n.recipient_session_id,n.recipient_scope_generation,
  n.organization_id,n.team_id,n.recipient_user_id);
 IF r.endpoint_id IS NULL OR r.revoked_at IS NOT NULL OR r.organization_id<>n.organization_id OR r.team_id<>n.team_id
  OR r.user_id<>n.recipient_user_id OR r.session_id<>n.recipient_session_id OR r.scope_generation<>n.recipient_scope_generation
  OR r.family_id<>n.family_id OR r.selection_generation<>n.selection_generation OR r.handoff_generation<>n.handoff_generation
  OR b IS NULL OR b->>'subject_version' IS DISTINCT FROM n.recipient_subject_version::text
  OR security.notification_endpoint_active(r) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification registration retired' USING ERRCODE='42501'; END IF;
 SELECT x.expires_at INTO expiry FROM public.refresh_tokens x WHERE x.family_id=n.family_id AND x.session_id=n.recipient_session_id
  AND x.user_id=n.recipient_user_id AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp() FOR SHARE;
 IF expiry IS NULL THEN RAISE EXCEPTION 'Original notification family retired' USING ERRCODE='42501'; END IF;
 RETURN LEAST(expiry,(b->>'expires_at')::timestamptz);
END $registration$;
ALTER FUNCTION security.lock_notification_intent_registration(security.notification_intents) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.lock_notification_intent_registration(security.notification_intents) FROM PUBLIC;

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
