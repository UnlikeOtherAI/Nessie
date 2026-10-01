-- Original author outbox: metadata only. No serving SELECT or caller source tuples.
CREATE TABLE security.notification_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,team_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('mention','announcement','approval_requested','knowledge_published','task_assigned')),
 parent_id uuid NOT NULL,parent_revision text NOT NULL CHECK(parent_revision~'^[0-9a-f]{64}$'),
 parent_metadata jsonb NOT NULL CHECK(jsonb_typeof(parent_metadata)='object'),recipient_user_id uuid NOT NULL,
 author_user_id uuid NOT NULL,subject_version bigint NOT NULL,author_control jsonb NOT NULL,
 source_authority_ref uuid NOT NULL REFERENCES security.source_authority_grants(id),
 source_authority_fence text NOT NULL CHECK(source_authority_fence~'^[0-9a-f]{64}$'),
 endpoint_kind text,endpoint_id uuid,recipient_session_id uuid,recipient_scope_generation bigint,
 recipient_subject_version bigint,family_id uuid,selection_generation text,handoff_generation bigint,
 state text NOT NULL CHECK(state IN ('prepared','unavailable','materialized')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),materialized_at timestamptz,alert_id uuid,
 CHECK((state='unavailable' AND endpoint_id IS NULL AND endpoint_kind IS NULL AND recipient_session_id IS NULL
  AND recipient_scope_generation IS NULL AND recipient_subject_version IS NULL AND family_id IS NULL
  AND selection_generation IS NULL AND handoff_generation IS NULL)
  OR (state IN ('prepared','materialized') AND endpoint_kind IN ('native','web') AND endpoint_id IS NOT NULL
   AND recipient_session_id IS NOT NULL AND recipient_scope_generation>=0 AND recipient_subject_version>=0
   AND family_id IS NOT NULL AND selection_generation~'^[0-9a-f]{64}$' AND handoff_generation>=0)),
 CHECK((state='materialized')=(materialized_at IS NOT NULL AND alert_id IS NOT NULL)),
 UNIQUE(source_authority_ref,source_authority_fence,kind,parent_id,parent_revision,recipient_user_id)
);
CREATE TABLE security.notification_intent_prepares (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),intent_id uuid NOT NULL REFERENCES security.notification_intents(id),
 backend_pid integer NOT NULL,full_xid text NOT NULL,author_control jsonb NOT NULL,expires_at timestamptz NOT NULL,
 UNIQUE(intent_id,backend_pid,full_xid)
);
CREATE TABLE security.notification_intent_effects (
 intent_id uuid PRIMARY KEY REFERENCES security.notification_intents(id),backend_pid integer NOT NULL,full_xid text NOT NULL,
 receipt_kind text NOT NULL CHECK(receipt_kind IN ('uoa','local')),receipt_id uuid NOT NULL,receipt_fence text NOT NULL,
 alert_id uuid NOT NULL,expires_at timestamptz NOT NULL,
 CHECK(receipt_fence~'^[0-9a-f]{64}$')
);
-- @INTENT_TABLES@

-- This single fixed bridge accepts an original AUTH assertion on the actual
-- occupied content backend/xid. Generic require_control still requires AUTH login.
CREATE FUNCTION security.notification_transaction_control(input jsonb,operation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $control$
DECLARE fields jsonb; s jsonb:=security.require_team_scope(); c jsonb; expected_kind text;
BEGIN
 IF operation NOT IN ('auth_prepare_notification_intents','auth_bind_notification_endpoint',
  'auth_retire_notification_endpoint','auth_materialize_notification_intent')
  OR NOT pg_has_role(session_user,'nessie_runtime','MEMBER') OR jsonb_typeof(input)<>'object'
  OR octet_length(input::text)>24576 OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original notification transaction refused' USING ERRCODE='42501'; END IF;
 fields:=security.control_frame(input->>'_controlAssertion');
 expected_kind:=CASE s->>'authorityKind' WHEN 'human_session' THEN 'interactive_session'
  WHEN 'job_claim' THEN 'job_receipt' WHEN 'sweep_claim' THEN 'sweep_receipt'
  WHEN 'agent_credential' THEN 'credential_authority' WHEN 'voice_credential' THEN 'credential_authority' END;
 IF fields IS NULL OR fields->>1<>'nessie.auth-control.transaction.v1' OR fields->>7<>operation
  OR expected_kind IS NULL OR fields->>9<>expected_kind
  OR fields->>8<>encode(public.digest((input-'_controlAssertion')::text,'sha256'),'hex') THEN
  RAISE EXCEPTION 'Original notification transaction refused' USING ERRCODE='42501'; END IF;
 c:=security.control_metadata(fields);
 IF c->>'principalId' IS DISTINCT FROM s->>'principalId' OR c->>'subjectVersion' IS DISTINCT FROM s->>'subjectVersion'
  OR c->>'organizationId' IS DISTINCT FROM s->>'organizationId' OR c->>'teamId' IS DISTINCT FROM s->>'teamId'
  OR c->>'authorityRef' IS DISTINCT FROM s->>'authorityRef' OR c->>'authorityFence' IS DISTINCT FROM s->>'authorityFence'
  OR c->>'externalOrganizationId' IS DISTINCT FROM s->>'externalOrganizationId'
  OR c->>'externalTeamId' IS DISTINCT FROM s->>'externalTeamId'
  OR (c->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original notification author changed' USING ERRCODE='42501'; END IF;
 INSERT INTO security.control_use_receipts(nonce,operation,frame_digest,backend_pid,full_xid,expires_at)
 VALUES((fields->>25)::uuid,operation,encode(public.digest(input->>'_controlAssertion','sha256'),'hex'),
  pg_backend_pid(),pg_current_xact_id()::text,to_timestamp((fields->>24)::numeric/1000));
 PERFORM set_config('nessie.control_assertion',input->>'_controlAssertion',true);
 IF security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification author retired' USING ERRCODE='42501'; END IF;
 RETURN c;
EXCEPTION WHEN unique_violation OR data_exception THEN
 RAISE EXCEPTION 'Original notification transaction refused' USING ERRCODE='42501';
END $control$;
ALTER FUNCTION security.notification_transaction_control(jsonb,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.notification_transaction_control(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_transaction_control(jsonb,text) TO nessie_notification_commit_owner;

CREATE FUNCTION security.prepare_original_notification_intents(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $prepare$
DECLARE c jsonb; s jsonb:=security.require_team_scope(); metadata jsonb; parent uuid; revision text; source jsonb;
 candidate uuid; b security.push_registration_bindings; possible security.push_registration_bindings;
 binding jsonb; intent security.notification_intents;
 prepared jsonb:='[]'::jsonb; unavailable jsonb:='[]'::jsonb; expected_keys text[]; target_state text;
BEGIN
 c:=security.notification_transaction_control(input,'auth_prepare_notification_intents');
 expected_keys:=CASE input->>'kind' WHEN 'mention' THEN ARRAY['kind','messageId','recipientUserIds','_controlAssertion']
  WHEN 'announcement' THEN ARRAY['kind','messageId','recipientUserIds','_controlAssertion']
  WHEN 'approval_requested' THEN ARRAY['kind','approvalId','recipientUserIds','_controlAssertion']
  WHEN 'knowledge_published' THEN ARRAY['kind','pageId','versionId','recipientUserIds','_controlAssertion']
  WHEN 'task_assigned' THEN ARRAY['kind','taskId','eventKey','recipientUserIds','_controlAssertion'] END;
 IF expected_keys IS NULL OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE NOT k=ANY(expected_keys))
  OR NOT input ?& expected_keys OR jsonb_typeof(input->'recipientUserIds')<>'array'
  OR jsonb_array_length(input->'recipientUserIds')>100
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'recipientUserIds') v WHERE jsonb_typeof(v)<>'string')
  OR (SELECT count(*)<>count(DISTINCT v) FROM jsonb_array_elements_text(input->'recipientUserIds') v) THEN
  RAISE EXCEPTION 'Original notification grammar refused' USING ERRCODE='42501'; END IF;
 metadata:=security.notification_parent_metadata(input,c);
 IF metadata IS NULL OR security.notification_parent_written_here(metadata,c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification parent write required' USING ERRCODE='42501'; END IF;
 parent:=(metadata->>'parentId')::uuid; revision:=encode(public.digest(metadata::text,'sha256'),'hex');
 source:=security.capture_queue_source_authority();
 FOR candidate IN SELECT v::uuid FROM jsonb_array_elements_text(input->'recipientUserIds') v ORDER BY v LOOP
  IF candidate=(c->>'principalId')::uuid THEN CONTINUE; END IF;
  IF security.notification_parent_recipient(metadata,candidate,NULL) IS DISTINCT FROM true THEN
   CONTINUE; END IF;
  b:=NULL; binding:=NULL;
  FOR possible IN SELECT r.* FROM security.push_registration_bindings r
   WHERE r.organization_id=(s->>'organizationId')::uuid AND r.team_id=(s->>'teamId')::uuid
    AND r.user_id=candidate AND r.revoked_at IS NULL ORDER BY r.endpoint_kind,r.endpoint_id LOOP
   IF security.notification_endpoint_active(possible) IS DISTINCT FROM true THEN CONTINUE; END IF;
   SELECT x.* INTO b FROM security.push_registration_bindings x WHERE x.endpoint_kind=possible.endpoint_kind
    AND x.endpoint_id=possible.endpoint_id AND x.selection_generation=possible.selection_generation
    AND x.handoff_generation=possible.handoff_generation AND x.revoked_at IS NULL FOR SHARE;
   IF b.endpoint_id IS NULL THEN CONTINUE; END IF;
   binding:=security.notification_recipient_binding(b.session_id,b.scope_generation,b.organization_id,b.team_id,b.user_id);
   IF binding IS NOT NULL THEN EXIT; END IF;
   b:=NULL;
   binding:=NULL;
  END LOOP;
  target_state:=CASE WHEN b.endpoint_id IS NULL THEN 'unavailable' ELSE 'prepared' END;
  INSERT INTO security.notification_intents(organization_id,team_id,kind,parent_id,parent_revision,parent_metadata,
   recipient_user_id,author_user_id,subject_version,author_control,source_authority_ref,source_authority_fence,
   endpoint_kind,endpoint_id,recipient_session_id,recipient_scope_generation,recipient_subject_version,
   family_id,selection_generation,handoff_generation,state)
  VALUES((s->>'organizationId')::uuid,(s->>'teamId')::uuid,input->>'kind',parent,revision,metadata,candidate,
   (s->>'principalId')::uuid,(s->>'subjectVersion')::bigint,c,(source->>'id')::uuid,source->>'fence',
   b.endpoint_kind,b.endpoint_id,b.session_id,b.scope_generation,(binding->>'subject_version')::bigint,
   b.family_id,b.selection_generation,b.handoff_generation,target_state)
  ON CONFLICT(source_authority_ref,source_authority_fence,kind,parent_id,parent_revision,recipient_user_id) DO NOTHING;
  SELECT n.* INTO intent FROM security.notification_intents n WHERE n.source_authority_ref=(source->>'id')::uuid
   AND n.source_authority_fence=source->>'fence' AND n.kind=input->>'kind' AND n.parent_id=parent
   AND n.parent_revision=revision AND n.recipient_user_id=candidate FOR SHARE;
  INSERT INTO security.notification_intent_prepares(intent_id,backend_pid,full_xid,author_control,expires_at)
  VALUES(intent.id,pg_backend_pid(),pg_current_xact_id()::text,c,to_timestamp((c->>'expiresAt')::numeric/1000))
  ON CONFLICT(intent_id,backend_pid,full_xid) DO NOTHING;
  IF intent.state='unavailable' THEN unavailable:=unavailable||to_jsonb(candidate);
  ELSE
   prepared:=prepared||to_jsonb(candidate);
   IF intent.state='prepared' THEN
    INSERT INTO public.queue_jobs(organization_id,team_id,isolation_state,data_kind,topic,payload,status,attempt,
     max_attempts,enqueued_at,idempotency_key,authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence)
    VALUES(intent.organization_id,intent.team_id,'active','TEAM_CONTENT_JOB','notification.materialize',
     jsonb_build_object('intentId',intent.id),'pending',0,3,clock_timestamp(),'notification-intent:'||intent.id,
     intent.author_user_id,source->>'kind',intent.source_authority_ref,intent.source_authority_fence)
    ON CONFLICT(organization_id,team_id,topic,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
   END IF;
  END IF;
 END LOOP;
 PERFORM security.lock_notification_author_control(c);
 RETURN jsonb_build_object('preparedRecipientUserIds',prepared,'unavailableRecipientUserIds',unavailable);
END $prepare$;
ALTER FUNCTION security.prepare_original_notification_intents(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.prepare_original_notification_intents(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.prepare_original_notification_intents(jsonb) TO nessie_runtime;

CREATE FUNCTION security.recheck_notification_intent_prepare() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE n security.notification_intents; metadata jsonb;
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text
  OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification prepare expired' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=NEW.intent_id FOR SHARE;
 IF n.id IS NULL OR security.notification_request_active(NEW.author_control) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification prepare retired' USING ERRCODE='42501'; END IF;
 PERFORM security.lock_notification_author_control(NEW.author_control);
 metadata:=security.notification_parent_metadata(security.notification_parent_input(n.parent_metadata),NEW.author_control);
 IF metadata IS DISTINCT FROM n.parent_metadata
  OR security.notification_parent_written_here(metadata,NEW.author_control) IS DISTINCT FROM true
  OR security.notification_parent_recipient(metadata,n.recipient_user_id,NULL) IS DISTINCT FROM true
  OR security.source_authority_active(n.source_authority_ref,n.source_authority_fence,n.organization_id,n.team_id,
   'user',n.author_user_id::text,n.subject_version::text) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification prepare changed' USING ERRCODE='42501'; END IF;
 IF n.state<>'unavailable' THEN PERFORM security.lock_notification_intent_registration(n); END IF;
 IF NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification prepare expired' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_notification_intent_prepare() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.recheck_notification_intent_prepare() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_notification_prepare AFTER INSERT ON security.notification_intent_prepares
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_notification_intent_prepare();
