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
