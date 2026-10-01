-- Only an actual native notification.materialize claim can locate its pinned intent.
CREATE FUNCTION security.original_notification_intent() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $target$
DECLARE s jsonb:=security.require_team_scope(); c security.job_claim_receipts; q record;
 n security.notification_intents;
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original notification claim required' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO c FROM security.job_claim_receipts x WHERE x.id=(s->>'authorityRef')::uuid
  AND x.fence=s->>'authorityFence' AND x.principal_kind='user' AND x.principal_id=s->>'principalId'
  AND x.subject_version::text=s->>'subjectVersion' AND x.organization_id::text=s->>'organizationId'
  AND x.team_id::text=s->>'teamId' AND x.settled_at IS NULL FOR SHARE;
 SELECT x.id,x.payload INTO q FROM public.queue_jobs x WHERE x.id=c.queue_job_id AND x.topic='notification.materialize'
  AND x.organization_id=c.organization_id AND x.team_id=c.team_id AND x.isolation_state='active'
  AND x.data_kind='TEAM_CONTENT_JOB' AND x.status='processing' AND x.attempt=c.attempt
  AND x.claim_receipt_id=c.id AND x.claim_fence=c.fence AND x.locked_until=c.lease_expires_at
  AND x.source_authority_ref=c.source_authority_ref AND x.source_authority_fence=c.source_authority_fence
  AND x.source_authority_kind=c.source_authority_kind AND x.authorizer_user_id::text=c.principal_id FOR SHARE;
 IF c.id IS NULL OR q.id IS NULL OR q.payload-jsonb_build_object('intentId',q.payload->'intentId')<>'{}'::jsonb
  OR jsonb_typeof(q.payload->'intentId') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'Original notification grammar refused' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=(q.payload->>'intentId')::uuid
  AND x.organization_id=c.organization_id AND x.team_id=c.team_id AND x.author_user_id::text=c.principal_id
  AND x.subject_version=c.subject_version AND x.source_authority_ref=c.source_authority_ref
  AND x.source_authority_fence=c.source_authority_fence AND x.state IN ('prepared','materialized') FOR SHARE;
 IF n.id IS NULL OR security.mcp_original_job_wall_clock(security.verified_team_frame()) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification intent retired' USING ERRCODE='42501'; END IF;
 PERFORM security.lock_notification_intent_registration(n);
 RETURN jsonb_build_object('intentId',n.id,'organizationId',n.organization_id,'teamId',n.team_id,
  'userId',n.recipient_user_id,'kind',n.kind);
END $target$;
ALTER FUNCTION security.original_notification_intent() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.original_notification_intent() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_notification_intent() TO nessie_runtime;

-- This private projection combines real receipts, never a fabricated UOA family.
CREATE FUNCTION security.notification_receipt_metadata(receipt_kind text,receipt_id uuid,receipt_fence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $receipt$
DECLARE result jsonb;
BEGIN
 IF receipt_kind='uoa' THEN
  SELECT jsonb_build_object('requestControl',r.request_control,'userId',r.user_id,'organizationId',r.organization_id,
   'teamId',r.team_id,'sessionId',r.session_id,'scopeGeneration',r.scope_generation::text,
   'subjectVersion',r.subject_version::text,'familyId',r.family_id,'endpointKind',r.endpoint_kind,
   'endpointId',r.endpoint_id,'selectionGeneration',r.selection_generation,
   'handoffGeneration',r.registration_handoff_generation::text,'expiresAt',r.expires_at) INTO result
  FROM security.uoa_family_use_receipts r WHERE r.id=receipt_id AND r.fence=receipt_fence
   AND r.purpose='push_recipient_personal_settings' AND r.consumed_at IS NOT NULL;
 ELSIF receipt_kind='local' THEN
  SELECT jsonb_build_object('requestControl',r.request_control,'userId',r.user_id,'organizationId',r.organization_id,
   'teamId',r.team_id,'sessionId',r.session_id,'scopeGeneration',r.scope_generation::text,
   'subjectVersion',r.subject_version::text,'familyId',r.family_id,'endpointKind',r.endpoint_kind,
   'endpointId',r.endpoint_id,'selectionGeneration',r.selection_generation,
   'handoffGeneration',r.handoff_generation::text,'expiresAt',r.expires_at) INTO result
  FROM security.local_notification_receipts r WHERE r.id=receipt_id AND r.fence=receipt_fence;
 ELSE RAISE EXCEPTION 'Original notification receipt kind refused' USING ERRCODE='42501'; END IF;
 RETURN result;
END $receipt$;
ALTER FUNCTION security.notification_receipt_metadata(text,uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_receipt_metadata(text,uuid,text) FROM PUBLIC;

CREATE FUNCTION security.materialize_original_notification_intent(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $materialize$
DECLARE c jsonb; r jsonb; original_control jsonb; claim security.job_claim_receipts; q record;
 n security.notification_intents; metadata jsonb; s jsonb:=security.require_team_scope(); alert uuid;
 event_id bigint; at_time timestamptz; source_event_key text; event_data jsonb; alert_kind text; expiry timestamptz;
BEGIN
 c:=security.notification_transaction_control(input,'auth_materialize_notification_intent');
 IF c->>'kind'<>'interactive_session' OR input->>'receiptKind' NOT IN ('uoa','local')
  OR NOT input ?& ARRAY['receiptKind','receiptId','receiptFence','_controlAssertion']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k
   WHERE k NOT IN ('receiptKind','receiptId','receiptFence','_controlAssertion')) THEN
  RAISE EXCEPTION 'Original notification consumer refused' USING ERRCODE='42501'; END IF;
 r:=security.notification_receipt_metadata(input->>'receiptKind',(input->>'receiptId')::uuid,input->>'receiptFence');
 IF r IS NULL OR r->>'userId' IS DISTINCT FROM s->>'principalId'
  OR r->>'sessionId' IS DISTINCT FROM s->>'authorityRef' OR r->>'scopeGeneration' IS DISTINCT FROM s->>'authorityFence'
  OR r->>'organizationId' IS DISTINCT FROM s->>'organizationId' OR r->>'teamId' IS DISTINCT FROM s->>'teamId' THEN
  RAISE EXCEPTION 'Original recipient consumer changed' USING ERRCODE='42501'; END IF;
 IF input->>'receiptKind'='uoa' THEN
  PERFORM security.capture_original_notification_commit((input->>'receiptId')::uuid,input->>'receiptFence');
 ELSE PERFORM security.capture_local_notification_commit((input->>'receiptId')::uuid,input->>'receiptFence'); END IF;
 original_control:=r->'requestControl';
 IF original_control->>'kind'<>'job_receipt' THEN
  RAISE EXCEPTION 'An original queued intent is required' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO claim FROM security.job_claim_receipts x WHERE x.id=(original_control->>'authorityRef')::uuid
  AND x.fence=original_control->>'authorityFence' AND x.settled_at IS NULL FOR SHARE;
 SELECT x.id,x.payload INTO q FROM public.queue_jobs x WHERE x.id=claim.queue_job_id AND x.topic='notification.materialize'
  AND x.claim_receipt_id=claim.id AND x.claim_fence=claim.fence AND x.status='processing'
  AND x.locked_until=claim.lease_expires_at AND x.attempt=claim.attempt AND x.isolation_state='active'
  AND x.data_kind='TEAM_CONTENT_JOB' AND x.organization_id=claim.organization_id AND x.team_id=claim.team_id
  AND x.source_authority_ref=claim.source_authority_ref AND x.source_authority_fence=claim.source_authority_fence
  AND x.source_authority_kind=claim.source_authority_kind AND x.authorizer_user_id::text=claim.principal_id FOR SHARE;
 IF q.id IS NULL OR jsonb_typeof(q.payload->'intentId') IS DISTINCT FROM 'string'
  OR q.payload-jsonb_build_object('intentId',q.payload->'intentId')<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Original intent claim grammar refused' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=(q.payload->>'intentId')::uuid
  AND x.organization_id=claim.organization_id AND x.team_id=claim.team_id
  AND x.author_user_id::text=claim.principal_id AND x.subject_version=claim.subject_version
  AND x.recipient_user_id::text=r->>'userId' AND x.source_authority_ref=claim.source_authority_ref
  AND x.source_authority_fence=claim.source_authority_fence FOR UPDATE;
 IF n.id IS NULL OR n.state NOT IN ('prepared','materialized')
  OR n.endpoint_kind IS DISTINCT FROM r->>'endpointKind' OR n.endpoint_id::text IS DISTINCT FROM r->>'endpointId'
  OR n.recipient_session_id::text IS DISTINCT FROM r->>'sessionId'
  OR n.recipient_scope_generation::text IS DISTINCT FROM r->>'scopeGeneration'
  OR n.recipient_subject_version::text IS DISTINCT FROM r->>'subjectVersion'
  OR n.family_id::text IS DISTINCT FROM r->>'familyId'
  OR n.selection_generation IS DISTINCT FROM r->>'selectionGeneration'
  OR n.handoff_generation::text IS DISTINCT FROM r->>'handoffGeneration' THEN
  RAISE EXCEPTION 'Original intent registration changed' USING ERRCODE='42501'; END IF;
 metadata:=security.notification_parent_metadata(security.notification_parent_input(n.parent_metadata),original_control);
 IF metadata IS DISTINCT FROM n.parent_metadata
  OR security.notification_parent_recipient(metadata,n.recipient_user_id,c->>'uoaOrganizationRole') IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original intent parent or recipient retired' USING ERRCODE='42501'; END IF;
 expiry:=LEAST(security.lock_notification_intent_registration(n),security.lock_notification_author_control(original_control),
  (r->>'expiresAt')::timestamptz,to_timestamp((c->>'expiresAt')::numeric/1000));
 IF expiry IS NULL OR expiry<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification consumer expired' USING ERRCODE='42501'; END IF;
 IF n.state='materialized' THEN RETURN jsonb_build_object('materialized',true,'alertId',n.alert_id); END IF;
 at_time:=clock_timestamp();source_event_key:='notification:'||n.kind||':'||n.parent_id||':'||n.parent_revision;
 alert_kind:=CASE WHEN n.kind='announcement' THEN 'mention' ELSE n.kind END;
 IF n.kind IN ('task_assigned','knowledge_published') THEN
  UPDATE public.user_alerts a SET read_at=at_time WHERE a.organization_id=n.organization_id AND a.team_id=n.team_id
   AND a.user_id=n.recipient_user_id AND a.isolation_state='active' AND a.read_at IS NULL
   AND a.kind=alert_kind::public."UserAlertKind"
   AND CASE n.kind WHEN 'task_assigned' THEN a.task_id=n.parent_id ELSE a.knowledge_page_id=n.parent_id END
   AND a.event_key IS DISTINCT FROM source_event_key;
 END IF;
 INSERT INTO public.user_alerts(organization_id,team_id,isolation_state,user_id,kind,is_announcement,event_key,
  message_id,thread_id,channel_id,project_id,task_id,knowledge_page_id,approval_request_id,actor_user_id,actor_agent_id,created_at)
 VALUES(n.organization_id,n.team_id,'active',n.recipient_user_id,alert_kind::public."UserAlertKind",
  COALESCE((metadata->>'isAnnouncement')::boolean,false),source_event_key,(metadata->>'messageId')::uuid,
  (metadata->>'threadId')::uuid,(metadata->>'channelId')::uuid,(metadata->>'projectId')::uuid,
  (metadata->>'taskId')::uuid,(metadata->>'pageId')::uuid,(metadata->>'approvalId')::uuid,
  CASE WHEN n.kind IN ('task_assigned','knowledge_published') THEN n.author_user_id
   ELSE (metadata->>'actorUserId')::uuid END,(metadata->>'actorAgentId')::uuid,at_time)
 ON CONFLICT(organization_id,team_id,user_id,event_key) DO NOTHING;
 SELECT a.id INTO alert FROM public.user_alerts a WHERE a.organization_id=n.organization_id AND a.team_id=n.team_id
  AND a.user_id=n.recipient_user_id AND a.event_key=source_event_key FOR SHARE;
 IF alert IS NULL THEN RAISE EXCEPTION 'Original intent alert refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.notification_intent_effects(intent_id,backend_pid,full_xid,receipt_kind,receipt_id,receipt_fence,alert_id,expires_at)
 VALUES(n.id,pg_backend_pid(),pg_current_xact_id()::text,input->>'receiptKind',(input->>'receiptId')::uuid,
  input->>'receiptFence',alert,expiry);
 PERFORM security.enqueue_notification_intent_attention(n.id);
 IF n.kind<>'approval_requested' THEN
  event_data:=jsonb_strip_nulls(jsonb_build_object('userId',n.recipient_user_id,'kind',alert_kind,
   'isAnnouncement',COALESCE((metadata->>'isAnnouncement')::boolean,false),'messageId',metadata->>'messageId',
   'threadId',metadata->>'threadId','channelId',metadata->>'channelId','actorUserId',metadata->>'actorUserId',
   'actorAgentId',metadata->>'actorAgentId','createdAt',to_char(at_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  INSERT INTO public.realtime_events(organization_id,team_id,isolation_state,recipient_user_id,event_type,payload,
   delivery_kind,replayable,idempotency_key) VALUES(n.organization_id,n.team_id,'active',n.recipient_user_id,'alert.created',
   jsonb_build_object('message',jsonb_build_object('type','event','event','alert.created','data',event_data,
    'ts',event_data->>'createdAt'),'scopes',jsonb_build_array(jsonb_build_object('kind','user',
     'organizationId',n.organization_id,'userId',n.recipient_user_id))),'durable_ws',true,'notification-intent:'||n.id)
   ON CONFLICT(organization_id,team_id,idempotency_key) DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NOT NULL THEN PERFORM pg_notify('nessie_realtime',jsonb_build_object('v',1,'lane','event',
   'eventId',event_id::text,'organizationId',n.organization_id,'teamId',n.team_id)::text); END IF;
 END IF;
 UPDATE security.notification_intents SET state='materialized',materialized_at=at_time,alert_id=alert WHERE id=n.id;
 RETURN jsonb_build_object('materialized',true,'alertId',alert);
END $materialize$;
ALTER FUNCTION security.materialize_original_notification_intent(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.materialize_original_notification_intent(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.materialize_original_notification_intent(jsonb) TO nessie_runtime;
-- A single fixed child retains the author grant of this exact metadata intent.
CREATE FUNCTION security.notification_intent_child_permitted(incoming jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $child$
DECLARE s jsonb:=security.verified_scope(); n security.notification_intents; e security.notification_intent_effects;
BEGIN
 IF s IS NULL OR incoming->>'topic' IS DISTINCT FROM 'attention.dispatch'
  OR incoming->>'status' IS DISTINCT FROM 'pending' OR incoming->>'attempt' IS DISTINCT FROM '0'
  OR incoming->>'max_attempts' IS DISTINCT FROM '3' OR incoming->>'isolation_state' IS DISTINCT FROM 'active'
  OR incoming->>'data_kind' IS DISTINCT FROM 'TEAM_CONTENT_JOB' OR incoming->>'claim_receipt_id' IS NOT NULL
  OR incoming->>'claim_fence' IS NOT NULL OR incoming->>'locked_until' IS NOT NULL
  OR incoming->>'organization_id' IS DISTINCT FROM s->>'organizationId'
  OR incoming->>'team_id' IS DISTINCT FROM s->>'teamId' OR s->>'authorityKind'<>'human_session'
  OR s->>'principalKind'<>'user' THEN RETURN false; END IF;
 SELECT x.* INTO e FROM security.notification_intent_effects x WHERE x.backend_pid=pg_backend_pid()
  AND x.full_xid=pg_current_xact_id()::text AND x.alert_id::text=incoming->'payload'->>'alertId'
  AND incoming->'payload'=jsonb_build_object('alertId',x.alert_id) AND x.expires_at>clock_timestamp();
 SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=e.intent_id;
 RETURN n.id IS NOT NULL AND n.organization_id::text=s->>'organizationId' AND n.team_id::text=s->>'teamId'
  AND n.recipient_user_id::text=s->>'principalId' AND n.recipient_session_id::text=s->>'authorityRef'
  AND n.recipient_scope_generation::text=s->>'authorityFence'
  AND incoming->>'idempotency_key'='attention:'||e.alert_id
  AND incoming->>'authorizer_user_id'=n.author_user_id::text
  AND incoming->>'source_authority_ref'=n.source_authority_ref::text
  AND incoming->>'source_authority_fence'=n.source_authority_fence
  AND incoming->>'source_authority_kind'=(security.source_authority_record(n.source_authority_ref,n.source_authority_fence)->>'sourceKind')
  AND security.source_authority_active(n.source_authority_ref,n.source_authority_fence,n.organization_id,n.team_id,
   'user',n.author_user_id::text,n.subject_version::text);
END $child$;
ALTER FUNCTION security.notification_intent_child_permitted(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_intent_child_permitted(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_intent_child_permitted(jsonb) TO nessie_auth_broker_owner;

CREATE FUNCTION security.enqueue_notification_intent_attention(intent uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $enqueue$
DECLARE n security.notification_intents; e security.notification_intent_effects; source jsonb;
BEGIN
 SELECT x.* INTO e FROM security.notification_intent_effects x WHERE x.intent_id=intent
  AND x.backend_pid=pg_backend_pid() AND x.full_xid=pg_current_xact_id()::text AND x.expires_at>clock_timestamp();
 SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=e.intent_id;
 IF n.id IS NULL THEN RAISE EXCEPTION 'Original notification child refused' USING ERRCODE='42501'; END IF;
 source:=security.source_authority_record(n.source_authority_ref,n.source_authority_fence);
 INSERT INTO public.queue_jobs(organization_id,team_id,isolation_state,data_kind,topic,payload,status,attempt,
  max_attempts,enqueued_at,idempotency_key,authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence)
 VALUES(n.organization_id,n.team_id,'active','TEAM_CONTENT_JOB','attention.dispatch',jsonb_build_object('alertId',e.alert_id),
  'pending',0,3,clock_timestamp(),'attention:'||e.alert_id,n.author_user_id,source->>'sourceKind',
  n.source_authority_ref,n.source_authority_fence)
 ON CONFLICT(organization_id,team_id,topic,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
END $enqueue$;
ALTER FUNCTION security.enqueue_notification_intent_attention(uuid) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.enqueue_notification_intent_attention(uuid) FROM PUBLIC;

ALTER FUNCTION security.queue_source_binding_permitted(jsonb) RENAME TO queue_source_before_notification_intents;
REVOKE ALL ON FUNCTION security.queue_source_before_notification_intents(jsonb) FROM nessie_dispatch_broker_owner;
UPDATE security.protected_catalogue SET object_name='queue_source_before_notification_intents'
 WHERE schema_name='security' AND object_kind='function' AND object_name='queue_source_binding_permitted' AND signature='3802';
CREATE FUNCTION security.queue_source_binding_permitted(incoming jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
BEGIN
 IF security.notification_intent_child_permitted(incoming) THEN RETURN true; END IF;
 RETURN security.queue_source_before_notification_intents(incoming);
END $source$;
ALTER FUNCTION security.queue_source_binding_permitted(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.queue_source_binding_permitted(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.queue_source_binding_permitted(jsonb) TO nessie_dispatch_broker_owner;

CREATE FUNCTION security.recheck_notification_intent_effect() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE n security.notification_intents;r jsonb;metadata jsonb;c jsonb:=security.current_control();
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text OR NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification materialization expired' USING ERRCODE='42501'; END IF;
 IF NEW.receipt_kind='uoa' THEN PERFORM security.capture_original_notification_commit(NEW.receipt_id,NEW.receipt_fence);
 ELSE PERFORM security.capture_local_notification_commit(NEW.receipt_id,NEW.receipt_fence); END IF;
 r:=security.notification_receipt_metadata(NEW.receipt_kind,NEW.receipt_id,NEW.receipt_fence);
 SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=NEW.intent_id AND x.state='materialized'
  AND x.alert_id=NEW.alert_id FOR SHARE;
 IF n.id IS NULL OR r IS NULL OR c->>'principalId' IS DISTINCT FROM n.recipient_user_id::text
  OR c->>'authorityRef' IS DISTINCT FROM n.recipient_session_id::text
  OR c->>'authorityFence' IS DISTINCT FROM n.recipient_scope_generation::text
  OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original recipient materialization retired' USING ERRCODE='42501'; END IF;
 metadata:=security.notification_parent_metadata(security.notification_parent_input(n.parent_metadata),r->'requestControl');
 IF metadata IS DISTINCT FROM n.parent_metadata
  OR security.notification_parent_recipient(metadata,n.recipient_user_id,c->>'uoaOrganizationRole') IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification materialization parent changed' USING ERRCODE='42501'; END IF;
 PERFORM security.lock_notification_intent_registration(n);
 PERFORM security.lock_notification_author_control(r->'requestControl');
 IF NEW.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification materialization expired' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_notification_intent_effect() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.recheck_notification_intent_effect() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_notification_materialization AFTER INSERT ON security.notification_intent_effects
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_notification_intent_effect();
GRANT EXECUTE ON FUNCTION security.materialize_original_notification_intent(jsonb) TO nessie_runtime;
GRANT SELECT(event_key,kind,task_id,knowledge_page_id),INSERT,UPDATE(read_at) ON public.user_alerts TO nessie_notification_commit_owner;
CREATE POLICY original_notification_alert_write ON public.user_alerts TO nessie_notification_commit_owner
 USING(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND user_id::text=security.verified_scope()->>'principalId'
  AND security.original_notification_execution_permit())
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND user_id::text=security.verified_scope()->>'principalId'
  AND security.original_notification_execution_permit());
CREATE POLICY original_notification_attention_child ON public.queue_jobs FOR INSERT TO nessie_notification_commit_owner
 WITH CHECK(security.notification_intent_child_permitted(to_jsonb(queue_jobs)));
GRANT INSERT ON public.realtime_events TO nessie_notification_commit_owner;
GRANT SELECT(id) ON public.realtime_events TO nessie_notification_commit_owner;
GRANT USAGE,SELECT ON SEQUENCE public.realtime_events_id_seq TO nessie_notification_commit_owner;
CREATE POLICY original_notification_fixed_outbox ON public.realtime_events FOR INSERT TO nessie_notification_commit_owner
 WITH CHECK(organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND recipient_user_id::text=security.verified_scope()->>'principalId'
  AND event_type='alert.created' AND security.original_notification_execution_permit());
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('enqueue_notification_intent_attention','materialize_original_notification_intent','notification_intent_child_permitted','notification_receipt_metadata','original_notification_intent','queue_source_binding_permitted','recheck_notification_intent_effect') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('auth_registered_endpoint_active','queue_source_before_notification_intents') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['queue_jobs','realtime_events','user_alerts']);
