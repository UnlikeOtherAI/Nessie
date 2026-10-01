-- One occupied original recipient unit; no serving producer tuple or signer is exported.
CREATE FUNCTION security.notification_original_producer() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $producer$
DECLARE s jsonb:=security.require_team_scope();result jsonb;
BEGIN
 IF s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user' THEN RETURN NULL; END IF;
 SELECT jsonb_build_object('requestControl',r.request_control,'executionOriginClaimId',r.execution_origin_claim_id,
  'organizationId',r.organization_id,'teamId',r.team_id) INTO result
 FROM security.notification_producer_commits p JOIN security.uoa_family_use_receipts r
  ON r.id=p.receipt_id AND r.fence=p.receipt_fence WHERE p.backend_pid=pg_backend_pid()
   AND p.full_xid=pg_current_xact_id()::text AND p.expires_at>clock_timestamp()
   AND r.purpose='push_recipient_personal_settings' AND r.consumed_at IS NOT NULL
   AND p.organization_id::text=s->>'organizationId' AND p.team_id::text=s->>'teamId'
   AND p.user_id::text=s->>'principalId' AND p.session_id::text=s->>'authorityRef'
   AND p.scope_generation::text=s->>'authorityFence';
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT jsonb_build_object('requestControl',r.request_control,'executionOriginClaimId',r.execution_origin_claim_id,
  'organizationId',r.organization_id,'teamId',r.team_id) INTO result
 FROM security.local_notification_commits p JOIN security.local_notification_receipts r
  ON r.id=p.receipt_id AND r.fence=p.receipt_fence WHERE p.backend_pid=pg_backend_pid()
   AND p.full_xid=pg_current_xact_id()::text AND p.expires_at>clock_timestamp() AND security.local_identity_enabled()
   AND r.organization_id::text=s->>'organizationId' AND r.team_id::text=s->>'teamId'
   AND r.user_id::text=s->>'principalId' AND r.session_id::text=s->>'authorityRef'
   AND r.scope_generation::text=s->>'authorityFence';
 RETURN result;
END $producer$;
ALTER FUNCTION security.notification_original_producer() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_original_producer() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_original_producer() TO nessie_mcp_execution_projection_owner;

CREATE OR REPLACE FUNCTION security.original_notification_execution_permit() RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
 SELECT security.notification_original_producer()->'requestControl'->>'kind'='job_receipt'
$permit$;
ALTER FUNCTION security.original_notification_execution_permit() OWNER TO nessie_notification_commit_owner;

CREATE OR REPLACE FUNCTION security.original_notification_parent_visible(root_kind text,root_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $privacy$
DECLARE original jsonb:=security.notification_original_producer()->'requestControl';claim security.job_claim_receipts;
BEGIN
 IF original->>'kind' IS DISTINCT FROM 'job_receipt' THEN RETURN false; END IF;
 SELECT c.* INTO claim FROM security.job_claim_receipts c WHERE c.id=(original->>'authorityRef')::uuid
  AND c.fence=original->>'authorityFence' AND c.principal_kind='user' AND c.principal_id=original->>'principalId'
  AND c.subject_version::text=original->>'subjectVersion' AND c.organization_id::text=original->>'organizationId'
  AND c.team_id::text=original->>'teamId' AND c.settled_at IS NULL
  AND c.admission_expires_at>clock_timestamp() AND c.lease_expires_at>clock_timestamp();
 RETURN claim.id IS NOT NULL AND security.private_pa_original_lineage_visible(root_kind,root_id,
  original||jsonb_build_object('authorityKind','job_claim','principalKind','user'));
END $privacy$;
ALTER FUNCTION security.original_notification_parent_visible(text,uuid) OWNER TO nessie_mcp_execution_projection_owner;

CREATE FUNCTION security.lock_local_notification_execution(receipt_id uuid,receipt_fence text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $parents$
DECLARE r security.local_notification_receipts;topic text;payload_digest text;parents jsonb;
 origin security.notification_execution_origins;
BEGIN
 SELECT a.* INTO r FROM security.local_notification_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Original local notification request missing' USING ERRCODE='42501'; END IF;
 IF r.request_control->>'kind'<>'job_receipt' THEN RETURN true; END IF;
 IF security.original_notification_execution_permit() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original local execution frame refused' USING ERRCODE='42501'; END IF;
 SELECT q.topic,encode(public.digest(q.payload::text,'sha256'),'hex') INTO topic,payload_digest
  FROM public.queue_jobs q JOIN security.job_claim_receipts c ON c.queue_job_id=q.id
  WHERE c.id=(r.request_control->>'authorityRef')::uuid AND c.fence=r.request_control->>'authorityFence';
 SELECT x.* INTO origin FROM security.notification_execution_origins x WHERE x.claim_id=r.execution_origin_claim_id
  AND x.claim_fence=r.request_control->>'authorityFence' AND x.organization_id=r.organization_id AND x.team_id=r.team_id
  AND x.principal_id=r.request_control->>'principalId' AND x.subject_version::text=r.request_control->>'subjectVersion';
 IF origin.claim_id IS NULL OR topic IS NULL OR origin.queue_topic IS DISTINCT FROM topic
  OR origin.queue_payload_digest IS DISTINCT FROM payload_digest THEN RETURN false; END IF;
 IF topic<>'run.execute' THEN RETURN true; END IF;
 parents:=security.mcp_original_execution_projection_for_claim((r.request_control->>'authorityRef')::uuid,
  r.request_control->>'authorityFence');
 RETURN parents=origin.native_parents;
END $parents$;
ALTER FUNCTION security.lock_local_notification_execution(uuid,text) OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.lock_local_notification_execution(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_local_notification_execution(uuid,text) TO nessie_notification_commit_owner;

CREATE FUNCTION security.notification_registration_for_request(p security.push_registration_bindings,c jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $registration$
DECLARE job security.job_claim_receipts;q record;n security.notification_intents;
BEGIN
 IF c->>'kind'<>'job_receipt' THEN RETURN true; END IF;
 SELECT x.* INTO job FROM security.job_claim_receipts x WHERE x.id=(c->>'authorityRef')::uuid
  AND x.fence=c->>'authorityFence' AND x.settled_at IS NULL;
 SELECT x.topic,x.payload INTO q FROM public.queue_jobs x WHERE x.id=job.queue_job_id
  AND x.claim_receipt_id=job.id AND x.claim_fence=job.fence AND x.status='processing';
 IF q.topic='notification.materialize' THEN
  SELECT x.* INTO n FROM security.notification_intents x WHERE x.id=(q.payload->>'intentId')::uuid;
  IF n.id IS NULL THEN RETURN false; END IF;
 ELSIF q.topic='attention.dispatch' THEN
  SELECT x.* INTO n FROM security.notification_intents x WHERE x.alert_id=(q.payload->>'alertId')::uuid;
  IF n.id IS NULL THEN RETURN true; END IF;
 ELSE RETURN true; END IF;
 RETURN n.organization_id=job.organization_id AND n.team_id=job.team_id AND n.author_user_id::text=job.principal_id
  AND n.source_authority_ref=job.source_authority_ref AND n.source_authority_fence=job.source_authority_fence
  AND n.recipient_user_id=p.user_id AND n.endpoint_kind=p.endpoint_kind AND n.endpoint_id=p.endpoint_id
  AND n.recipient_session_id=p.session_id AND n.recipient_scope_generation=p.scope_generation
  AND n.family_id=p.family_id AND n.selection_generation=p.selection_generation AND n.handoff_generation=p.handoff_generation;
END $registration$;
ALTER FUNCTION security.notification_registration_for_request(security.push_registration_bindings,jsonb)
 OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_registration_for_request(security.push_registration_bindings,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_registration_for_request(security.push_registration_bindings,jsonb)
 TO nessie_auth_broker_owner;

ALTER FUNCTION security.auth_registered_endpoint_active(security.push_registration_bindings)
 RENAME TO auth_endpoint_before_notification_intents;
UPDATE security.protected_catalogue SET object_name='auth_endpoint_before_notification_intents'
 WHERE schema_name='security' AND object_name='auth_registered_endpoint_active' AND object_kind='function';
CREATE FUNCTION security.auth_registered_endpoint_active(registration security.push_registration_bindings) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $endpoint$
 SELECT security.notification_endpoint_active(registration)
  AND security.notification_registration_for_request(registration,security.current_control())
$endpoint$;
ALTER FUNCTION security.auth_registered_endpoint_active(security.push_registration_bindings) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_registered_endpoint_active(security.push_registration_bindings) FROM PUBLIC;
