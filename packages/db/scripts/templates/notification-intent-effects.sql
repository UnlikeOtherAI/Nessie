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
