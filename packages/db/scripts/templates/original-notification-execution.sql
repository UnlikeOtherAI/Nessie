-- The existing closed projector retains the original claim. This extra purpose
-- is private to one real AUTH212 receipt and one occupied recipient transaction.
CREATE FUNCTION security.original_notification_execution_permit() RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
 SELECT EXISTS(SELECT 1 FROM security.notification_producer_commits p
  JOIN security.uoa_family_use_receipts r ON r.id=p.receipt_id AND r.fence=p.receipt_fence
  WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
   AND p.expires_at>clock_timestamp() AND r.purpose='push_recipient_personal_settings'
   AND r.consumed_at IS NOT NULL AND r.request_control->>'kind'='job_receipt'
   AND p.organization_id::text=security.verified_scope()->>'organizationId'
   AND p.team_id::text=security.verified_scope()->>'teamId'
   AND p.user_id::text=security.verified_scope()->>'principalId'
   AND p.session_id::text=security.verified_scope()->>'authorityRef'
   AND p.scope_generation::text=security.verified_scope()->>'authorityFence'
   AND security.verified_scope()->>'authorityKind'='human_session')
$permit$;
ALTER FUNCTION security.original_notification_execution_permit() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.original_notification_execution_permit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_notification_execution_permit()
 TO nessie_mcp_execution_projection_owner;

GRANT SELECT ON security.notification_producer_commits,security.uoa_family_use_receipts,
 security.job_claim_receipts TO nessie_mcp_execution_projection_owner;
CREATE POLICY original_notification_projection ON security.notification_producer_commits
 FOR SELECT TO nessie_mcp_execution_projection_owner
 USING(backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text);
CREATE POLICY original_notification_projection ON security.uoa_family_use_receipts
 FOR SELECT TO nessie_mcp_execution_projection_owner USING(true);
CREATE POLICY original_notification_projection ON security.job_claim_receipts
 FOR SELECT TO nessie_mcp_execution_projection_owner USING(true);

-- Captured before any issuer/settings await; no serving role can supply or
-- change the native parent snapshot. Deleting the original claim retires it.
CREATE TABLE security.notification_execution_origins (
 claim_id uuid PRIMARY KEY REFERENCES security.job_claim_receipts(id) ON DELETE CASCADE,
 claim_fence text NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 principal_id text NOT NULL,subject_version bigint NOT NULL,queue_topic text NOT NULL,
 queue_payload_digest text NOT NULL,native_parents jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),CHECK(claim_fence~'^[0-9a-f]{64}$')
);
ALTER TABLE security.notification_execution_origins OWNER TO nessie_data_owner;
ALTER TABLE security.notification_execution_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_execution_origins FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_execution_origins FROM PUBLIC;
GRANT SELECT,INSERT ON security.notification_execution_origins TO nessie_mcp_execution_projection_owner;
GRANT SELECT ON security.notification_execution_origins TO nessie_auth_broker_owner;
CREATE POLICY original_execution_capture ON security.notification_execution_origins
 TO nessie_mcp_execution_projection_owner USING(true) WITH CHECK(true);
CREATE POLICY original_execution_receipt ON security.notification_execution_origins
 FOR SELECT TO nessie_auth_broker_owner USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','notification_execution_origins','table','PRIVATE_AUTHORITY');

-- Only the private metadata projector sees the sealed original author. The
-- recipient's serving scope and private-content policies remain unchanged.
CREATE FUNCTION security.original_notification_parent_visible(root_kind text,root_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $privacy$
DECLARE original jsonb;
BEGIN
 IF security.original_notification_execution_permit() IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT r.request_control||jsonb_build_object('authorityKind','job_claim','principalKind','user') INTO original
 FROM security.notification_producer_commits p JOIN security.uoa_family_use_receipts r
  ON r.id=p.receipt_id AND r.fence=p.receipt_fence JOIN security.job_claim_receipts c
  ON c.id=(r.request_control->>'authorityRef')::uuid AND c.fence=r.request_control->>'authorityFence'
 WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
  AND c.principal_kind='user' AND c.principal_id=r.request_control->>'principalId'
  AND c.subject_version::text=r.request_control->>'subjectVersion'
  AND c.organization_id=r.organization_id AND c.team_id=r.team_id
  AND c.settled_at IS NULL AND c.admission_expires_at>clock_timestamp() AND c.lease_expires_at>clock_timestamp();
 RETURN original IS NOT NULL AND security.private_pa_original_lineage_visible(root_kind,root_id,original);
END $privacy$;
ALTER FUNCTION security.original_notification_parent_visible(text,uuid) OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.original_notification_parent_visible(text,uuid) FROM PUBLIC;

-- @NOTIFICATION_EXECUTION_PARENT_POLICIES@
-- @NOTIFICATION_CANONICAL_EXECUTION_PROJECTION@

CREATE FUNCTION security.capture_original_notification_execution_origin() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $origin$
DECLARE s jsonb:=security.require_team_scope(); topic text; payload_digest text;
 parents jsonb:='{}'::jsonb; origin security.notification_execution_origins;
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original notification job required' USING ERRCODE='42501'; END IF;
 SELECT q.topic,encode(public.digest(q.payload::text,'sha256'),'hex') INTO topic,payload_digest
 FROM public.queue_jobs q WHERE q.claim_receipt_id=(s->>'authorityRef')::uuid
  AND q.claim_fence=s->>'authorityFence' AND q.organization_id::text=s->>'organizationId'
  AND q.team_id::text=s->>'teamId' AND q.status='processing' FOR SHARE;
 IF topic IS NULL THEN RAISE EXCEPTION 'Original notification job retired' USING ERRCODE='42501'; END IF;
 IF topic='run.execute' THEN
  parents:=security.mcp_original_execution_projection_for_claim((s->>'authorityRef')::uuid,s->>'authorityFence'); END IF;
 SELECT a.* INTO origin FROM security.notification_execution_origins a WHERE a.claim_id=(s->>'authorityRef')::uuid;
 IF origin.claim_id IS NULL THEN
  INSERT INTO security.notification_execution_origins(claim_id,claim_fence,organization_id,team_id,
   principal_id,subject_version,queue_topic,queue_payload_digest,native_parents)
  VALUES((s->>'authorityRef')::uuid,s->>'authorityFence',(s->>'organizationId')::uuid,(s->>'teamId')::uuid,
   s->>'principalId',(s->>'subjectVersion')::bigint,topic,payload_digest,parents);
 ELSIF origin.claim_fence IS DISTINCT FROM s->>'authorityFence'
  OR origin.organization_id::text IS DISTINCT FROM s->>'organizationId' OR origin.team_id::text IS DISTINCT FROM s->>'teamId'
  OR origin.principal_id IS DISTINCT FROM s->>'principalId' OR origin.subject_version::text IS DISTINCT FROM s->>'subjectVersion'
  OR origin.queue_topic IS DISTINCT FROM topic OR origin.queue_payload_digest IS DISTINCT FROM payload_digest
  OR origin.native_parents IS DISTINCT FROM parents THEN
  RAISE EXCEPTION 'Original notification parents replaced' USING ERRCODE='42501'; END IF;
 PERFORM security.require_team_scope();
 RETURN true;
END $origin$;
ALTER FUNCTION security.capture_original_notification_execution_origin() OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.capture_original_notification_execution_origin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_original_notification_execution_origin() TO nessie_runtime;

-- Both callers share the same canonical native parents and original queue.
CREATE OR REPLACE FUNCTION security.mcp_original_execution_context() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
DECLARE s jsonb:=security.require_team_scope();
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original executable claim required' USING ERRCODE='42501'; END IF;
 RETURN security.mcp_original_execution_projection_for_claim((s->>'authorityRef')::uuid,s->>'authorityFence')-'_origin';
END $execution$;
ALTER FUNCTION security.mcp_original_execution_context() OWNER TO nessie_mcp_execution_projection_owner;

CREATE FUNCTION security.lock_original_notification_execution(receipt_id uuid,receipt_fence text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $parents$
DECLARE r security.uoa_family_use_receipts; topic text; payload_digest text;
 parents jsonb; origin security.notification_execution_origins;
BEGIN
 SELECT a.* INTO r FROM security.uoa_family_use_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence
  AND a.purpose='push_recipient_personal_settings' AND a.consumed_at IS NOT NULL;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Original notification request missing' USING ERRCODE='42501'; END IF;
 IF r.request_control->>'kind'<>'job_receipt' THEN RETURN true; END IF;
 IF security.original_notification_execution_permit() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification execution frame refused' USING ERRCODE='42501'; END IF;
 SELECT q.topic,encode(public.digest(q.payload::text,'sha256'),'hex') INTO topic,payload_digest
 FROM public.queue_jobs q JOIN security.job_claim_receipts c ON c.queue_job_id=q.id
  WHERE c.id=(r.request_control->>'authorityRef')::uuid AND c.fence=r.request_control->>'authorityFence';
 IF topic IS NULL THEN RAISE EXCEPTION 'Original notification queue missing' USING ERRCODE='42501'; END IF;
 SELECT a.* INTO origin FROM security.notification_execution_origins a
  WHERE a.claim_id=r.execution_origin_claim_id AND a.claim_fence=r.request_control->>'authorityFence'
   AND a.organization_id=r.organization_id AND a.team_id=r.team_id
   AND a.principal_id=r.request_control->>'principalId'
   AND a.subject_version::text=r.request_control->>'subjectVersion';
 IF origin.claim_id IS NULL OR origin.queue_topic IS DISTINCT FROM topic
  OR origin.queue_payload_digest IS DISTINCT FROM payload_digest THEN RETURN false; END IF;
 IF topic<>'run.execute' THEN RETURN true; END IF;
 parents:=security.mcp_original_execution_projection_for_claim((r.request_control->>'authorityRef')::uuid,
  r.request_control->>'authorityFence');
 RETURN origin.native_parents=parents;
END $parents$;
ALTER FUNCTION security.lock_original_notification_execution(uuid,text) OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.lock_original_notification_execution(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_original_notification_execution(uuid,text) TO nessie_notification_commit_owner;
