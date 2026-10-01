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
ALTER TABLE security.notification_intents OWNER TO nessie_data_owner;
ALTER TABLE security.notification_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_intents FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_intents','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_intents TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_intents TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
ALTER TABLE security.notification_intent_prepares OWNER TO nessie_data_owner;
ALTER TABLE security.notification_intent_prepares ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_intent_prepares FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_intent_prepares FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_intent_prepares','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_intent_prepares TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_intent_prepares TO nessie_notification_commit_owner USING(true) WITH CHECK(true);
ALTER TABLE security.notification_intent_effects OWNER TO nessie_data_owner;
ALTER TABLE security.notification_intent_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_intent_effects FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_intent_effects FROM PUBLIC;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class) VALUES('security','notification_intent_effects','table','PRIVATE_AUTHORITY');
GRANT SELECT,INSERT,UPDATE ON security.notification_intent_effects TO nessie_notification_commit_owner;
CREATE POLICY original_notification_metadata_nessie_notification_commit_owner ON security.notification_intent_effects TO nessie_notification_commit_owner USING(true) WITH CHECK(true);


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
-- A fixed notification control keeps its real original source. Local is an
-- explicit offline mode with unbound native authority; UOA never falls back.
CREATE FUNCTION security.notification_request_active(c jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE s jsonb;b jsonb;
BEGIN
 IF c IS NULL OR c->>'kind' NOT IN ('interactive_session','credential_authority','job_receipt','sweep_receipt')
  OR (c->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN RETURN false; END IF;
 IF c->>'externalOrganizationId' IS NOT NULL THEN
  IF security.local_identity_enabled() THEN RETURN false; END IF;
  RETURN security.auth_family_request_active(c||jsonb_build_object('operation','auth_begin_purpose_capability'));
 END IF;
 IF NOT security.local_identity_enabled() OR c->>'externalTeamId' IS NOT NULL OR c->>'uoaSubject' IS NOT NULL
  OR c->>'uoaTokenVersion' IS NOT NULL THEN RETURN false; END IF;
 IF c->>'kind' IN ('job_receipt','sweep_receipt') THEN
  RETURN security.auth_family_request_active(c||jsonb_build_object('operation','auth_begin_purpose_capability'));
 END IF;
 s:=c||jsonb_build_object('principalKind','user','authorityKind',CASE c->>'kind'
  WHEN 'interactive_session' THEN 'human_session' ELSE c->>'issuerId' END);
 IF c->>'kind'='interactive_session' THEN
  b:=security.notification_recipient_binding((c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,
   (c->>'organizationId')::uuid,(c->>'teamId')::uuid,(c->>'principalId')::uuid);
  RETURN b IS NOT NULL AND b->>'subject_version'=c->>'subjectVersion'
   AND b->>'localOrganizationRole'=c->>'uoaOrganizationRole';
 END IF;
 b:=security.credential_source_metadata(s);
 RETURN b IS NOT NULL AND b->>'external_org_id' IS NULL AND b->>'uoa_subject' IS NULL;
END $source$;
ALTER FUNCTION security.notification_request_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.notification_request_active(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_request_active(jsonb) TO nessie_notification_commit_owner,nessie_auth_broker_owner;

CREATE FUNCTION security.lock_notification_author_control(c jsonb) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $author$
DECLARE binding_expiry timestamptz;
 job security.job_claim_receipts; sweep security.sweep_claim_receipts; boot security.worker_boot_receipts;
 grant_row security.source_authority_grants; source jsonb; source_table text; source_id uuid; expiry timestamptz;
 issuer_expiry timestamptz; queue_id uuid; target_id uuid;
BEGIN

 IF c->>'kind' IN ('interactive_session','credential_authority') THEN
  IF c->>'kind'='interactive_session' THEN
   SELECT b.expires_at INTO binding_expiry FROM security.session_authority_bindings b
    WHERE b.session_id=(c->>'authorityRef')::uuid AND b.scope_generation=(c->>'authorityFence')::bigint
     AND b.principal_id::text=c->>'principalId' AND b.subject_version::text=c->>'subjectVersion'
     AND b.organization_id=(c->>'organizationId')::uuid AND b.team_id=(c->>'teamId')::uuid FOR SHARE;
   issuer_expiry:=security.lock_notification_issuer('human_session',(c->>'authorityRef')::uuid,
    c->>'authorityFence',(c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,(c->>'organizationId')::uuid,(c->>'teamId')::uuid);
  ELSE
   SELECT b.expires_at INTO binding_expiry FROM security.credential_authority_bindings b
    WHERE b.credential_kind=c->>'issuerId' AND b.credential_id=(c->>'authorityRef')::uuid
     AND b.credential_fence=c->>'authorityFence' AND b.principal_id::text=c->>'principalId'
     AND b.subject_version::text=c->>'subjectVersion' AND b.organization_id=(c->>'organizationId')::uuid
     AND b.team_id=(c->>'teamId')::uuid FOR SHARE;
   issuer_expiry:=security.lock_notification_issuer(c->>'issuerId',(c->>'authorityRef')::uuid,
    c->>'authorityFence',(c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,(c->>'organizationId')::uuid,(c->>'teamId')::uuid);
  END IF;
  IF binding_expiry IS NULL THEN
   RAISE EXCEPTION 'Original notification binding retired' USING ERRCODE='42501'; END IF;
  expiry:=LEAST(binding_expiry,issuer_expiry);
 ELSIF c->>'kind' IN ('job_receipt','sweep_receipt') THEN
  IF c->>'kind'='job_receipt' THEN
   SELECT a.* INTO job FROM security.job_claim_receipts a WHERE a.id=(c->>'authorityRef')::uuid
    AND a.fence=c->>'authorityFence' AND a.organization_id=(c->>'organizationId')::uuid AND a.team_id=(c->>'teamId')::uuid
    AND a.principal_kind='user' AND a.principal_id=c->>'principalId'
    AND a.subject_version::text=c->>'subjectVersion' AND a.settled_at IS NULL FOR SHARE;
   IF job.id IS NULL OR job.admission_expires_at IS NULL OR job.admission_digest<>job.nonce_digest THEN
    RAISE EXCEPTION 'Original notification job retired' USING ERRCODE='42501'; END IF;
   SELECT q.id INTO queue_id FROM public.queue_jobs q WHERE q.id=job.queue_job_id
    AND q.organization_id=(c->>'organizationId')::uuid AND q.team_id=(c->>'teamId')::uuid AND q.isolation_state='active'
    AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing' AND q.attempt=job.attempt
    AND q.claim_receipt_id=job.id AND q.claim_fence=job.fence AND q.locked_until=job.lease_expires_at
    AND q.source_authority_ref=job.source_authority_ref AND q.source_authority_fence=job.source_authority_fence
    AND q.source_authority_kind=job.source_authority_kind FOR SHARE;
   IF queue_id IS NULL THEN RAISE EXCEPTION 'Original notification queue retired' USING ERRCODE='42501'; END IF;
   SELECT b.* INTO boot FROM security.worker_boot_receipts b WHERE b.id=job.worker_boot_id FOR SHARE;
   SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=job.source_authority_ref
    AND g.grant_fence=job.source_authority_fence FOR SHARE;
   expiry:=LEAST(job.lease_expires_at,job.admission_expires_at);
  ELSE
   SELECT a.* INTO sweep FROM security.sweep_claim_receipts a WHERE a.id=(c->>'authorityRef')::uuid
    AND a.fence=c->>'authorityFence' AND a.organization_id=(c->>'organizationId')::uuid AND a.team_id=(c->>'teamId')::uuid
    AND a.principal_kind='user' AND a.principal_id=c->>'principalId'
    AND a.subject_version::text=c->>'subjectVersion' AND a.settled_at IS NULL
    AND NOT a.effect_terminal FOR SHARE;
   IF sweep.id IS NULL OR sweep.admission_expires_at IS NULL OR sweep.admission_digest<>sweep.nonce_digest THEN
    RAISE EXCEPTION 'Original notification sweep retired' USING ERRCODE='42501'; END IF;
   SELECT t.id INTO target_id FROM security.sweep_target_refs t WHERE t.id=sweep.target_id
    AND t.organization_id=(c->>'organizationId')::uuid AND t.team_id=(c->>'teamId')::uuid AND t.kind=sweep.kind
    AND t.source_variant=sweep.source_variant AND t.target_table=sweep.target_table
    AND t.target_key=sweep.target_key AND t.revision=sweep.target_revision FOR SHARE;
   IF target_id IS NULL THEN RAISE EXCEPTION 'Original notification target retired' USING ERRCODE='42501'; END IF;
   CASE sweep.kind||':'||sweep.source_variant
 WHEN 'task_set_due:primary' THEN PERFORM 1 FROM public.task_sets WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'ticket_work_reconcile:ticket_work' THEN PERFORM 1 FROM public.agent_ticket_work WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'ticket_work_reconcile:ticket_policy' THEN PERFORM 1 FROM public.executor_standing_policies WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'ticket_work_reconcile:ticket_dead_job' THEN PERFORM 1 FROM public.queue_jobs WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'scheduled_trigger_due:primary' THEN PERFORM 1 FROM public.agent_triggers WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'agent_reminder_due:primary' THEN PERFORM 1 FROM public.agent_reminders WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'gmail_send_due:gmail_action' THEN PERFORM 1 FROM public.gmail_draft_actions WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'gmail_send_due:mailbox_send_action' THEN PERFORM 1 FROM public.mailbox_send_actions WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'dashboard_source_due:primary' THEN PERFORM 1 FROM public.dashboard_data_sources WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'board_source_due:primary' THEN PERFORM 1 FROM public.board_sources WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'board_webhook_renew_due:primary' THEN PERFORM 1 FROM public.board_sources WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'failed_trigger_delivery:primary' THEN PERFORM 1 FROM public.agent_trigger_deliveries WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'agent_delegation_reconcile:primary' THEN PERFORM 1 FROM public.agent_delegations WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'mailbox_dispatch:primary' THEN PERFORM 1 FROM public.agent_mailbox_messages WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'pending_thread_batch:primary' THEN PERFORM 1 FROM public.run_thread_pending_messages WHERE seq=sweep.target_key::bigint FOR SHARE;
 WHEN 'comms_subscription_renew:primary' THEN PERFORM 1 FROM public.comms_subscriptions WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'comms_incremental_due:primary' THEN PERFORM 1 FROM public.comms_connections WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'comms_endpoint_due:primary' THEN PERFORM 1 FROM public.comms_endpoints WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'comms_meta_verify_due:primary' THEN PERFORM 1 FROM public.comms_meta_page_connections WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'deepwater_watch_due:primary' THEN PERFORM 1 FROM public.product_integration_runs WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'deepwater_unconfirmed_reap:primary' THEN PERFORM 1 FROM public.product_integration_runs WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'deepcrm_tools_due:primary' THEN PERFORM 1 FROM public.product_team_enablements WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'reconcile_contacts:primary' THEN PERFORM 1 FROM public.comms_contact_identities WHERE id=sweep.target_key::uuid FOR SHARE;
 ELSE RAISE EXCEPTION 'Original notification target kind refused' USING ERRCODE='42501'; END CASE;
IF NOT FOUND THEN RAISE EXCEPTION 'Original notification target missing' USING ERRCODE='42501'; END IF;
   SELECT b.* INTO boot FROM security.worker_boot_receipts b WHERE b.id=sweep.worker_boot_id FOR SHARE;
   SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=sweep.source_authority_ref
    AND g.grant_fence=sweep.source_authority_fence FOR SHARE;
   expiry:=LEAST(sweep.lease_expires_at,sweep.admission_expires_at);
  END IF;
  IF boot.id IS NULL OR boot.revoked_at IS NOT NULL OR grant_row.id IS NULL
   OR grant_row.mode NOT IN ('interactive','configured') OR grant_row.principal_kind<>'user'
   OR grant_row.principal_id IS DISTINCT FROM c->>'principalId'
   OR grant_row.subject_version::text IS DISTINCT FROM c->>'subjectVersion'
   OR grant_row.organization_id<>(c->>'organizationId')::uuid OR grant_row.team_id<>(c->>'teamId')::uuid
   OR grant_row.external_org_id IS DISTINCT FROM c->>'externalOrganizationId'
   OR grant_row.external_team_id IS DISTINCT FROM c->>'externalTeamId'
   OR grant_row.uoa_subject IS DISTINCT FROM c->>'uoaSubject'
   OR grant_row.uoa_token_version::text IS DISTINCT FROM c->>'uoaTokenVersion'
   OR grant_row.revoked_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM security.scope_deployments d
    WHERE d.singleton AND d.active AND d.audience=boot.deployment_audience AND d.generation=boot.generation) THEN
   RAISE EXCEPTION 'Original notification source retired' USING ERRCODE='42501'; END IF;
  issuer_expiry:=security.lock_notification_issuer(grant_row.issuing_authority_kind,
   grant_row.issuing_authority_ref,grant_row.issuing_authority_fence,grant_row.authorizer_user_id,
   grant_row.subject_version,(c->>'organizationId')::uuid,(c->>'teamId')::uuid);
  IF grant_row.mode='configured' THEN
   source_table:=security.configured_source_table(grant_row.source_kind);
   IF source_table IS NULL THEN RAISE EXCEPTION 'Original configured source refused' USING ERRCODE='42501'; END IF;
   EXECUTE format('SELECT id FROM public.%I WHERE id=$1 AND organization_id=$2 AND team_id=$3
    AND isolation_state=''active'' AND source_authority_generation=$4 AND source_authority_ref=$5
    AND source_authority_fence=$6 FOR SHARE',source_table)
    INTO source_id USING grant_row.source_ref,(c->>'organizationId')::uuid,(c->>'teamId')::uuid,grant_row.source_generation,
     grant_row.id,grant_row.grant_fence;
   IF source_id IS NULL THEN RAISE EXCEPTION 'Original configured generation retired' USING ERRCODE='42501'; END IF;
   IF grant_row.source_kind='board_source' THEN
    PERFORM 1 FROM public.board_source_connections p JOIN public.board_sources b ON b.connection_id=p.id
     WHERE b.id=source_id AND p.organization_id=(c->>'organizationId')::uuid AND p.team_id=(c->>'teamId')::uuid
      AND p.isolation_state='active' FOR SHARE OF p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Original board connection retired' USING ERRCODE='42501'; END IF;
   END IF;
   source:=security.configured_source_metadata(grant_row.source_kind,grant_row.source_ref);
   IF source IS NULL OR source->>'generation' IS DISTINCT FROM grant_row.source_generation::text
    OR source->>'active' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Original configured source inactive' USING ERRCODE='42501'; END IF;
  END IF;
  expiry:=LEAST(expiry,boot.expires_at,COALESCE(grant_row.expires_at,'infinity'::timestamptz),issuer_expiry);
  IF security.source_authority_active(grant_row.id,grant_row.grant_fence,(c->>'organizationId')::uuid,(c->>'teamId')::uuid,
   'user',grant_row.principal_id,grant_row.subject_version::text) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Original notification grant retired' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Original notification author refused' USING ERRCODE='42501'; END IF;
 expiry:=LEAST(expiry,to_timestamp((c->>'expiresAt')::numeric/1000));
 IF expiry IS NULL OR expiry<=clock_timestamp() OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification author expired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $author$;
ALTER FUNCTION security.lock_notification_author_control(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.lock_notification_author_control(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_notification_author_control(jsonb) TO nessie_auth_broker_owner;

GRANT EXECUTE ON FUNCTION security.current_control(),security.control_frame(text),security.control_metadata(jsonb),
 security.require_team_scope(),security.capture_queue_source_authority(),security.source_authority_record(uuid,text),
 security.private_pa_original_lineage_visible(text,uuid,jsonb) TO nessie_notification_commit_owner;
GRANT EXECUTE ON FUNCTION security.current_control(),security.notification_request_active(jsonb),
 security.notification_transaction_control(jsonb,text) TO nessie_scope_verifier;
GRANT INSERT ON security.control_use_receipts TO nessie_scope_verifier;
CREATE POLICY original_notification_transaction ON security.control_use_receipts FOR INSERT TO nessie_scope_verifier WITH CHECK(true);
GRANT SELECT ON security.notification_intents TO nessie_auth_broker_owner;
CREATE POLICY original_notification_intent_source ON security.notification_intents FOR SELECT TO nessie_auth_broker_owner USING(true);
GRANT INSERT ON public.queue_jobs TO nessie_notification_commit_owner;
CREATE POLICY original_notification_prepare_job ON public.queue_jobs FOR INSERT TO nessie_notification_commit_owner
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND topic='notification.materialize'
  AND security.verified_scope()->>'principalKind'='user'
  AND authorizer_user_id::text=security.verified_scope()->>'principalId');
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('capture_queue_source_authority','control_frame','control_metadata','current_control','lock_notification_author_control','notification_request_active','notification_transaction_control','prepare_original_notification_intents','private_pa_original_lineage_visible','recheck_notification_intent_prepare','require_team_scope','source_authority_record') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('security',ARRAY['control_use_receipts','notification_intent_effects','notification_intent_prepares','notification_intents']);
SELECT security.record_table_contracts('public',ARRAY['queue_jobs']);
