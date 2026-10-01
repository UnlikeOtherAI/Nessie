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
ALTER TABLE security.local_notification_receipts OWNER TO nessie_data_owner;
ALTER TABLE security.local_notification_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.local_notification_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.local_notification_receipts FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','local_notification_receipts','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT ON security.local_notification_receipts TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.local_notification_receipts TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
GRANT SELECT,INSERT ON security.local_notification_receipts TO nessie_auth_broker_owner;
CREATE POLICY original_notification_metadata_nessie_auth_broker_owner ON security.local_notification_receipts TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
GRANT SELECT ON security.local_notification_receipts TO nessie_mcp_execution_projection_owner;
CREATE POLICY original_notification_metadata_nessie_mcp_execution_projection_owner ON security.local_notification_receipts TO nessie_mcp_execution_projection_owner USING(true) WITH CHECK(true);
ALTER TABLE security.local_notification_commits OWNER TO nessie_data_owner;
ALTER TABLE security.local_notification_commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.local_notification_commits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.local_notification_commits FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','local_notification_commits','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT ON security.local_notification_commits TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.local_notification_commits TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
GRANT SELECT,INSERT ON security.local_notification_commits TO nessie_auth_broker_owner;
CREATE POLICY original_notification_metadata_nessie_auth_broker_owner ON security.local_notification_commits TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
GRANT SELECT ON security.local_notification_commits TO nessie_mcp_execution_projection_owner;
CREATE POLICY original_notification_metadata_nessie_mcp_execution_projection_owner ON security.local_notification_commits TO nessie_mcp_execution_projection_owner USING(true) WITH CHECK(true);
ALTER TABLE security.notification_local_role_reads OWNER TO nessie_data_owner;
ALTER TABLE security.notification_local_role_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_local_role_reads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_local_role_reads FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_local_role_reads','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT ON security.notification_local_role_reads TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_local_role_reads TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
GRANT SELECT,INSERT ON security.notification_local_role_reads TO nessie_auth_broker_owner;
CREATE POLICY original_notification_metadata_nessie_auth_broker_owner ON security.notification_local_role_reads TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
GRANT SELECT ON security.notification_local_role_reads TO nessie_mcp_execution_projection_owner;
CREATE POLICY original_notification_metadata_nessie_mcp_execution_projection_owner ON security.notification_local_role_reads TO nessie_mcp_execution_projection_owner USING(true) WITH CHECK(true);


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

-- Explicit local mode has actual native sessions/families; it never fabricates UOA handles.
CREATE FUNCTION security.local_notification_receipt_active(r security.local_notification_receipts) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $active$
DECLARE b jsonb;p security.push_registration_bindings;
BEGIN
 IF NOT security.local_identity_enabled() OR r.id IS NULL OR r.expires_at<=clock_timestamp()
  OR security.notification_request_active(r.request_control) IS DISTINCT FROM true THEN RETURN false; END IF;
 b:=security.notification_recipient_binding(r.session_id,r.scope_generation,r.organization_id,r.team_id,r.user_id);
 SELECT x.* INTO p FROM security.push_registration_bindings x WHERE x.endpoint_kind=r.endpoint_kind
  AND x.endpoint_id=r.endpoint_id;
 IF security.notification_endpoint_active(p) IS DISTINCT FROM true THEN RETURN false;END IF;
 SELECT x.* INTO p FROM security.push_registration_bindings x WHERE x.endpoint_kind=r.endpoint_kind
  AND x.endpoint_id=r.endpoint_id FOR SHARE;
 RETURN b IS NOT NULL AND b->>'subject_version'=r.subject_version::text
  AND b->>'localOrganizationRole'=r.organization_role AND b->>'localTeamRole' IS NOT DISTINCT FROM r.team_role
  AND p.endpoint_id IS NOT NULL AND p.revoked_at IS NULL AND p.organization_id=r.organization_id AND p.team_id=r.team_id
  AND p.user_id=r.user_id AND p.session_id=r.session_id AND p.scope_generation=r.scope_generation
  AND p.family_id=r.family_id AND p.selection_generation=r.selection_generation AND p.handoff_generation=r.handoff_generation
  AND security.notification_endpoint_active(p) AND EXISTS(SELECT 1 FROM public.refresh_tokens t
   WHERE t.id=r.local_token_id AND t.family_id=r.family_id AND t.session_id=r.session_id AND t.user_id=r.user_id
    AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp())
  AND NOT EXISTS(SELECT 1 FROM public.uoa_session_credentials u WHERE u.family_id=r.family_id);
END $active$;
ALTER FUNCTION security.local_notification_receipt_active(security.local_notification_receipts) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.local_notification_receipt_active(security.local_notification_receipts) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_notification_receipt_active(security.local_notification_receipts) TO nessie_auth_broker_owner;

ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_before_local_notification;
REVOKE ALL ON FUNCTION security.auth_begin_before_local_notification(jsonb) FROM nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_begin_before_local_notification'
 WHERE schema_name='security' AND object_kind='function' AND object_name='auth_begin_purpose_capability' AND signature='3802';
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $purpose$
DECLARE c jsonb;r security.local_notification_receipts;p security.push_registration_bindings;b jsonb;
 actor uuid;expiry timestamptz;token record;preferences jsonb;original uuid;candidate security.push_registration_bindings;
BEGIN
 IF input->>'purpose' NOT IN ('local_notification_recipient','admit_local_notification_recipient') THEN
  RETURN security.auth_begin_before_local_notification(input); END IF;
 c:=security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 IF NOT security.local_identity_enabled() OR c->>'externalOrganizationId' IS NOT NULL
  OR c->>'externalTeamId' IS NOT NULL OR c->>'uoaSubject' IS NOT NULL OR c->>'uoaTokenVersion' IS NOT NULL
  OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Explicit original local notification source required' USING ERRCODE='42501'; END IF;
 IF input->>'purpose'='admit_local_notification_recipient' THEN
  IF input-'_controlAssertion'-ARRAY['purpose','receiptId','receiptFence']<>'{}'::jsonb
   OR NOT input ?& ARRAY['purpose','receiptId','receiptFence','_controlAssertion'] THEN
   RAISE EXCEPTION 'Original local recipient receipt required' USING ERRCODE='42501'; END IF;
  SELECT x.* INTO r FROM security.local_notification_receipts x WHERE x.id=(input->>'receiptId')::uuid
   AND x.fence=input->>'receiptFence';
  IF r.id IS NULL OR security.local_notification_receipt_active(r) IS DISTINCT FROM true
   OR EXISTS(SELECT 1 FROM unnest(ARRAY['kind','issuerId','principalId','subjectVersion','organizationId','teamId',
    'authorityRef','authorityFence','externalOrganizationId','externalTeamId','uoaSubject','uoaTokenVersion']) k
    WHERE r.request_control->>k IS DISTINCT FROM c->>k) THEN RETURN NULL; END IF;
  b:=security.notification_recipient_binding(r.session_id,r.scope_generation,r.organization_id,r.team_id,r.user_id);
  RETURN jsonb_build_object('organizationId',r.organization_id,'teamId',r.team_id,'principalKind','user',
   'principalId',r.user_id,'subjectVersion',r.subject_version::text,'authorityKind','human_session',
   'authorityRef',r.session_id,'authorityFence',r.scope_generation::text,
   'evidenceDigest',encode(public.digest(r.id::text||':'||r.fence||':'||r.session_id::text,'sha256'),'hex'),
   'externalOrganizationId',NULL,'externalTeamId',NULL,'uoaSubject',NULL,'uoaTokenVersion',NULL,
   'localOrganizationRole',r.organization_role,'localTeamRole',r.team_role,'sourceMode','interactive',
   'expiresAt',floor(extract(epoch FROM LEAST(r.expires_at,(b->>'expires_at')::timestamptz,
     to_timestamp((c->>'expiresAt')::numeric/1000)))*1000)::bigint);
 END IF;
 IF input-'_controlAssertion'-ARRAY['purpose','userId']<>'{}'::jsonb
  OR NOT input ?& ARRAY['purpose','userId','_controlAssertion'] THEN
  RAISE EXCEPTION 'Original local recipient grammar refused' USING ERRCODE='42501'; END IF;
 actor:=(input->>'userId')::uuid;
 FOR candidate IN SELECT x.* FROM security.push_registration_bindings x WHERE x.organization_id=(c->>'organizationId')::uuid
  AND x.team_id=(c->>'teamId')::uuid AND x.user_id=actor AND x.revoked_at IS NULL
  ORDER BY x.endpoint_kind,x.endpoint_id LOOP
  IF security.notification_endpoint_active(candidate) IS DISTINCT FROM true THEN CONTINUE;END IF;
  SELECT x.* INTO p FROM security.push_registration_bindings x WHERE x.endpoint_kind=candidate.endpoint_kind
   AND x.endpoint_id=candidate.endpoint_id AND x.organization_id=candidate.organization_id AND x.team_id=candidate.team_id
   AND x.session_id=candidate.session_id AND x.scope_generation=candidate.scope_generation
   AND x.family_id=candidate.family_id AND x.selection_generation=candidate.selection_generation
   AND x.handoff_generation=candidate.handoff_generation AND x.revoked_at IS NULL FOR SHARE;
  IF p.endpoint_id IS NULL THEN CONTINUE;END IF;
  b:=security.notification_recipient_binding(p.session_id,p.scope_generation,p.organization_id,p.team_id,p.user_id);
  IF b IS NULL OR security.notification_endpoint_active(p) IS DISTINCT FROM true
   OR security.notification_registration_for_request(p,c) IS DISTINCT FROM true THEN CONTINUE; END IF;
  SELECT x.id,x.expires_at INTO token FROM public.refresh_tokens x WHERE x.family_id=p.family_id AND x.session_id=p.session_id
   AND x.user_id=p.user_id AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp() ORDER BY x.id LIMIT 1 FOR SHARE;
  IF token.id IS NULL OR EXISTS(SELECT 1 FROM public.uoa_session_credentials u WHERE u.family_id=p.family_id) THEN CONTINUE; END IF;
  expiry:=LEAST(token.expires_at,(b->>'expires_at')::timestamptz,to_timestamp((c->>'expiresAt')::numeric/1000));
  IF c->>'kind'='job_receipt' THEN
   SELECT x.claim_id INTO original FROM security.notification_execution_origins x
    WHERE x.claim_id=(c->>'authorityRef')::uuid AND x.claim_fence=c->>'authorityFence'
     AND x.organization_id=p.organization_id AND x.team_id=p.team_id AND x.principal_id=c->>'principalId'
     AND x.subject_version::text=c->>'subjectVersion';
   IF original IS NULL THEN RAISE EXCEPTION 'Original local notification parents missing' USING ERRCODE='42501'; END IF;
  END IF;
  INSERT INTO security.local_notification_receipts(request_control,user_id,organization_id,team_id,session_id,
   scope_generation,subject_version,family_id,local_token_id,endpoint_kind,endpoint_id,selection_generation,handoff_generation,
   organization_role,team_role,expires_at,execution_origin_claim_id)
  VALUES(c,actor,p.organization_id,p.team_id,p.session_id,p.scope_generation,(b->>'subject_version')::bigint,p.family_id,
   token.id,p.endpoint_kind,p.endpoint_id,p.selection_generation,p.handoff_generation,b->>'localOrganizationRole',
   b->>'localTeamRole',expiry,original) RETURNING * INTO r;
  SELECT COALESCE(u.preferences,'{}'::jsonb) INTO preferences FROM public.users u WHERE u.id=actor;
  RETURN jsonb_build_object('id',r.id,'fence',r.fence,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint,
   'userId',actor,'sessionId',r.session_id,'scopeGeneration',r.scope_generation::text,
   'organizationId',r.organization_id,'teamId',r.team_id,'preferences',preferences);
 END LOOP;
 RETURN NULL;
END $purpose$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.capture_local_notification_commit(receipt_id uuid,receipt_fence text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE s jsonb:=security.require_team_scope();r security.local_notification_receipts;
 p security.local_notification_commits;expiry timestamptz;b jsonb;signing record;frame jsonb:=security.verified_team_frame();
BEGIN
 SELECT x.* INTO r FROM security.local_notification_receipts x WHERE x.id=receipt_id AND x.fence=receipt_fence FOR SHARE;
 IF r.id IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR s->>'principalId' IS DISTINCT FROM r.user_id::text OR s->>'subjectVersion' IS DISTINCT FROM r.subject_version::text
  OR s->>'organizationId' IS DISTINCT FROM r.organization_id::text OR s->>'teamId' IS DISTINCT FROM r.team_id::text
  OR s->>'authorityRef' IS DISTINCT FROM r.session_id::text OR s->>'authorityFence' IS DISTINCT FROM r.scope_generation::text
  OR s->>'externalOrganizationId' IS NOT NULL OR s->>'externalTeamId' IS NOT NULL THEN
  RAISE EXCEPTION 'Original local recipient commit refused' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM security.scope_deployments WHERE singleton AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original local deployment retired' USING ERRCODE='42501'; END IF;
 SELECT expires_at,not_before,revoked_at INTO signing FROM security.scope_signing_keys WHERE key_id=frame->>20 FOR SHARE;
 b:=security.notification_recipient_binding(r.session_id,r.scope_generation,r.organization_id,r.team_id,r.user_id);
 PERFORM 1 FROM public.refresh_tokens x WHERE x.id=r.local_token_id AND x.family_id=r.family_id AND x.session_id=r.session_id
  AND x.user_id=r.user_id AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR signing.expires_at IS NULL OR signing.revoked_at IS NOT NULL OR signing.not_before>clock_timestamp()
  OR security.local_notification_receipt_active(r) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original local recipient commit retired' USING ERRCODE='42501'; END IF;
 expiry:=LEAST(r.expires_at,signing.expires_at,to_timestamp((s->>'expiresAt')::numeric/1000),
  security.lock_notification_author_control(r.request_control),(b->>'expires_at')::timestamptz);
 SELECT x.* INTO p FROM security.local_notification_commits x WHERE x.receipt_id=r.id;
 IF p.receipt_id IS NOT NULL AND (p.backend_pid<>pg_backend_pid() OR p.full_xid<>pg_current_xact_id()::text
  OR p.receipt_fence<>r.fence) THEN RAISE EXCEPTION 'Original local receipt already used' USING ERRCODE='42501'; END IF;
 IF p.receipt_id IS NULL THEN
  INSERT INTO security.local_notification_commits(receipt_id,receipt_fence,backend_pid,full_xid,expires_at)
  VALUES(r.id,r.fence,pg_backend_pid(),pg_current_xact_id()::text,expiry);
 END IF;
 IF security.lock_local_notification_execution(r.id,r.fence) IS DISTINCT FROM true OR expiry<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original local notification execution retired' USING ERRCODE='42501'; END IF;
 RETURN true;
END $commit$;
ALTER FUNCTION security.capture_local_notification_commit(uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.capture_local_notification_commit(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_local_notification_commit(uuid,text) TO nessie_runtime;

CREATE FUNCTION security.recheck_local_notification_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original local notification commit expired' USING ERRCODE='42501'; END IF;
 PERFORM security.capture_local_notification_commit(NEW.receipt_id,NEW.receipt_fence);
 RETURN NULL;
END $guard$;
ALTER FUNCTION security.recheck_local_notification_commit() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.recheck_local_notification_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_local_notification_commit AFTER INSERT ON security.local_notification_commits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_local_notification_commit();
CREATE OR REPLACE FUNCTION security.original_notification_pins(receipt_id uuid,receipt_fence text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $pins$
DECLARE r security.uoa_family_use_receipts; s jsonb:=security.require_team_scope(); f jsonb:=security.verified_team_frame();
 registration security.push_registration_bindings; family record; local_token record; expiry timestamptz;
 author_expiry timestamptz; signing record; binding_expiry timestamptz; recipient jsonb;
BEGIN
 SELECT a.* INTO r FROM security.uoa_family_use_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence
  AND a.purpose='push_recipient_personal_settings' AND a.consumed_at IS NOT NULL FOR SHARE;
 IF r.id IS NULL OR r.registration_handoff_generation IS NULL OR s->>'principalKind'<>'user'
  OR s->>'authorityKind'<>'human_session' OR s->>'principalId' IS DISTINCT FROM r.user_id::text
  OR s->>'organizationId' IS DISTINCT FROM r.organization_id::text OR s->>'teamId' IS DISTINCT FROM r.team_id::text
  OR s->>'authorityRef' IS DISTINCT FROM r.session_id::text OR s->>'authorityFence' IS DISTINCT FROM r.scope_generation::text
  OR s->>'subjectVersion' IS DISTINCT FROM r.subject_version::text
  OR s->>'externalOrganizationId' IS DISTINCT FROM r.external_org_id
  OR s->>'externalTeamId' IS DISTINCT FROM r.external_team_id
  OR r.request_control->>'organizationId' IS DISTINCT FROM r.organization_id::text
  OR r.request_control->>'teamId' IS DISTINCT FROM r.team_id::text
  OR r.request_control->>'externalOrganizationId' IS DISTINCT FROM r.external_org_id
  OR r.request_control->>'externalTeamId' IS DISTINCT FROM r.external_team_id THEN
  RAISE EXCEPTION 'Original recipient source refused' USING ERRCODE='42501'; END IF;
 -- Fixed order; these locks conflict with real retirement and selection writes.
 PERFORM 1 FROM security.scope_deployments WHERE singleton AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original deployment retired' USING ERRCODE='42501'; END IF;
 SELECT expires_at,not_before,revoked_at INTO signing FROM security.scope_signing_keys WHERE key_id=f->>20 FOR SHARE;
 PERFORM 1 FROM public.organizations WHERE id=r.organization_id FOR SHARE;
 PERFORM 1 FROM public.teams WHERE id=r.team_id AND organization_id=r.organization_id FOR SHARE;
 PERFORM 1 FROM public.users WHERE id=ANY(ARRAY[r.user_id,(r.request_control->>'principalId')::uuid]) ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.auth_sessions WHERE id=r.session_id FOR SHARE;
 SELECT b.expires_at INTO binding_expiry FROM security.session_authority_bindings b
  WHERE b.session_id=r.session_id AND b.scope_generation=r.scope_generation FOR SHARE;
 IF binding_expiry IS NULL THEN RAISE EXCEPTION 'Original recipient binding retired' USING ERRCODE='42501'; END IF;
 SELECT family_id,user_id,subject,organization_id,team_id,token_version,generation,last_local_token_id,
  refresh_token_expires_at INTO family FROM public.uoa_session_credentials WHERE family_id=r.family_id FOR SHARE;
 SELECT id,user_id,session_id,family_id,expires_at,revoked_at INTO local_token FROM public.refresh_tokens
  WHERE id=family.last_local_token_id FOR SHARE;
 IF r.endpoint_kind='native' THEN
  PERFORM 1 FROM public.device_tokens WHERE id=r.endpoint_id AND organization_id=r.organization_id
   AND user_id=r.user_id AND inactive_at IS NULL FOR SHARE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions WHERE id=r.endpoint_id AND organization_id=r.organization_id
   AND user_id=r.user_id FOR SHARE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint retired' USING ERRCODE='42501';END IF;
 SELECT b.* INTO registration FROM security.push_registration_bindings b
  WHERE b.endpoint_kind=r.endpoint_kind AND b.endpoint_id=r.endpoint_id FOR SHARE;

 IF NOT FOUND OR family.family_id IS NULL OR family.user_id<>r.user_id OR family.subject<>r.uoa_subject
  OR family.organization_id<>r.external_org_id OR family.team_id<>r.external_team_id
  OR family.token_version<>r.uoa_token_version OR family.generation<>r.family_generation+1
  OR local_token.id IS NULL OR local_token.user_id<>r.user_id OR local_token.session_id<>r.session_id
  OR local_token.family_id<>r.family_id OR local_token.revoked_at IS NOT NULL
  OR registration.endpoint_id IS NULL OR registration.revoked_at IS NOT NULL
  OR registration.organization_id<>r.organization_id OR registration.team_id<>r.team_id OR registration.user_id<>r.user_id
  OR registration.session_id<>r.session_id OR registration.scope_generation<>r.scope_generation
  OR registration.family_id<>r.family_id OR registration.selection_generation<>r.selection_generation
  OR registration.handoff_generation<>r.registration_handoff_generation THEN
  RAISE EXCEPTION 'Original family or registration retired' USING ERRCODE='42501'; END IF;
 -- Reuse the canonical exact SID/generation projection, whose owner reads only
 -- authority metadata. The AUTH-only endpoint checker requires an auth-control
 -- frame; this content transaction instead locks and verifies its own original
 -- endpoint above, without installing a replacement auth frame.
 recipient:=security.auth_recipient_session_binding(r.session_id,r.scope_generation,r.organization_id,r.team_id,r.user_id);
 IF recipient IS NULL OR recipient->>'subject_version' IS DISTINCT FROM r.subject_version::text
  OR recipient->>'uoa_token_version' IS DISTINCT FROM r.uoa_token_version::text
  OR recipient->>'uoa_subject' IS DISTINCT FROM r.uoa_subject
  OR recipient->>'external_org_id' IS DISTINCT FROM r.external_org_id
  OR recipient->>'external_team_id' IS DISTINCT FROM r.external_team_id THEN
  RAISE EXCEPTION 'Original recipient session retired' USING ERRCODE='42501'; END IF;
 author_expiry:=security.lock_original_notification_author(r.id,r.fence);
 expiry:=LEAST(r.expires_at,to_timestamp((r.request_control->>'expiresAt')::numeric/1000),
  to_timestamp((s->>'expiresAt')::numeric/1000),binding_expiry,(recipient->>'expires_at')::timestamptz,family.refresh_token_expires_at,
  local_token.expires_at,author_expiry,signing.expires_at);
 IF expiry IS NULL OR expiry<=clock_timestamp() OR signing.expires_at IS NULL
  OR family.refresh_token_expires_at IS NULL OR local_token.expires_at IS NULL
  OR signing.revoked_at IS NOT NULL OR signing.not_before>clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification clock expired' USING ERRCODE='42501'; END IF;
 IF NOT security.auth_family_request_active(r.request_control) THEN
  RAISE EXCEPTION 'Original notification author retired' USING ERRCODE='42501'; END IF;
 IF NOT security.lock_original_notification_execution(r.id,r.fence) THEN
  RAISE EXCEPTION 'Original notification execution retired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $pins$;
ALTER FUNCTION security.original_notification_pins(uuid,text) OWNER TO nessie_notification_commit_owner;
GRANT SELECT,INSERT ON security.notification_local_role_reads TO nessie_scope_verifier;
CREATE POLICY original_local_role_pin ON security.notification_local_role_reads TO nessie_scope_verifier USING(true) WITH CHECK(true);
GRANT UPDATE(user_id) ON public.organization_members,public.team_members TO nessie_scope_verifier;
GRANT UPDATE(id) ON public.organizations,public.teams TO nessie_scope_verifier;
CREATE POLICY original_local_notification_structure_lock ON public.organizations FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.organization_id=organizations.id)) WITH CHECK(false);
CREATE POLICY original_local_notification_structure_lock ON public.teams FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.organization_id=teams.organization_id AND p.team_id=teams.id)) WITH CHECK(false);
CREATE POLICY original_local_notification_role ON public.organization_members FOR SELECT TO nessie_scope_verifier USING(
 security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.organization_id=organization_members.organization_id AND p.user_id=organization_members.user_id));
CREATE POLICY original_local_notification_role ON public.team_members FOR SELECT TO nessie_scope_verifier USING(
 security.local_identity_enabled() AND EXISTS(SELECT 1 FROM security.notification_local_role_reads p
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.team_id=team_members.team_id AND p.user_id=team_members.user_id));
CREATE POLICY original_local_notification_role_lock ON public.organization_members FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled()) WITH CHECK(false);
CREATE POLICY original_local_notification_role_lock ON public.team_members FOR UPDATE TO nessie_scope_verifier
 USING(security.local_identity_enabled()) WITH CHECK(false);
GRANT SELECT(preferences) ON public.users TO nessie_auth_broker_owner;
GRANT EXECUTE ON FUNCTION security.notification_endpoint_active(security.push_registration_bindings) TO nessie_auth_broker_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('auth_begin_purpose_capability','capture_local_notification_commit','local_notification_receipt_active','lock_notification_intent_registration','notification_endpoint_active','notification_recipient_binding','original_notification_pins','recheck_local_notification_commit') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('notification_request_active','notification_transaction_control') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['local_notification_commits','local_notification_receipts','notification_local_role_reads']);
SELECT security.record_table_contracts('public',ARRAY['organization_members','organizations','team_members','teams','users']);
