-- Ordinary MCP calls retain every original source, parent lock and native expiry check.

-- Notification capture and COMMIT recheck additionally retain the unchanged metadata snapshot.

-- The purpose argument belongs to private fixed callers; serving roles receive no EXECUTE.

CREATE FUNCTION security.mcp_original_execution_projection_for_purpose(original_claim_id uuid,original_claim_fence text,retain_notification_origin boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
DECLARE installed jsonb:=security.require_team_scope(); s jsonb; p jsonb; actor uuid; parents record;
 original_claim security.job_claim_receipts; original_receipt security.uoa_family_use_receipts;
 ancestor_ids uuid[];
BEGIN

 SELECT c.* INTO original_claim FROM security.job_claim_receipts c WHERE c.id=original_claim_id AND c.fence=original_claim_fence
  AND c.principal_kind='user' AND c.settled_at IS NULL FOR SHARE;
 IF original_claim.id IS NULL OR original_claim.admission_expires_at IS NULL
  OR original_claim.admission_expires_at<=clock_timestamp() OR original_claim.lease_expires_at<=clock_timestamp()
  OR original_claim.admission_digest<>original_claim.nonce_digest THEN
  RAISE EXCEPTION 'Original executable claim retired' USING ERRCODE='42501'; END IF;
 IF installed->>'authorityKind'='job_claim' THEN
  IF installed->>'authorityRef' IS DISTINCT FROM original_claim_id::text OR installed->>'authorityFence' IS DISTINCT FROM original_claim_fence
   OR installed->>'principalId' IS DISTINCT FROM original_claim.principal_id
   OR installed->>'subjectVersion' IS DISTINCT FROM original_claim.subject_version::text
   OR installed->>'organizationId' IS DISTINCT FROM original_claim.organization_id::text
   OR installed->>'teamId' IS DISTINCT FROM original_claim.team_id::text THEN
   RAISE EXCEPTION 'Original executable scope changed' USING ERRCODE='42501'; END IF;
  s:=installed;
 ELSE
  IF security.original_notification_execution_permit() IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Original notification projection refused' USING ERRCODE='42501'; END IF;
  SELECT r.* INTO original_receipt FROM security.uoa_family_use_receipts r
   JOIN security.notification_producer_commits p ON p.receipt_id=r.id AND p.receipt_fence=r.fence
   WHERE p.backend_pid=pg_backend_pid() AND p.full_xid=pg_current_xact_id()::text
    AND r.request_control->>'kind'='job_receipt' AND r.request_control->>'authorityRef'=original_claim_id::text
    AND r.request_control->>'authorityFence'=original_claim_fence AND r.organization_id=original_claim.organization_id
    AND r.team_id=original_claim.team_id AND r.request_control->>'principalId'=original_claim.principal_id
    AND r.request_control->>'subjectVersion'=original_claim.subject_version::text;
  IF original_receipt.id IS NULL THEN
   RAISE EXCEPTION 'Original notification claim changed' USING ERRCODE='42501'; END IF;
  s:=original_receipt.request_control||jsonb_build_object('authorityKind','job_claim','principalKind','user',
   'sourceAuthorityRef',original_claim.source_authority_ref,'sourceAuthorityFence',original_claim.source_authority_fence);
 END IF;
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original executable claim required' USING ERRCODE='42501'; END IF;
 SELECT payload,authorizer_user_id INTO p,actor FROM public.queue_jobs
  WHERE claim_receipt_id=(s->>'authorityRef')::uuid AND claim_fence=s->>'authorityFence'
   AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
   AND status='processing' AND locked_until>clock_timestamp() AND topic='run.execute'
   AND source_authority_ref::text=s->>'sourceAuthorityRef' AND source_authority_fence=s->>'sourceAuthorityFence' FOR SHARE;
 IF p IS NULL OR actor::text IS DISTINCT FROM s->>'principalId' OR jsonb_typeof(p)<>'object'
  OR NOT p ?& ARRAY['actorContext','agentId','messageId','runId','taskId','threadId']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('actorContext','agentId','messageId','runId',
   'taskId','threadId','principalUserId','interactive','batchMessageIds','resumedByUserId','parentPlanId','parentPlanStepId',
   'parentWorkflowRunId','parentWorkflowStepRunId','promptOverride','preparedToolCalls','deepCrmContinuation'))
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['agentId','messageId','runId','taskId','threadId']) k
    WHERE jsonb_typeof(p->k) IS DISTINCT FROM 'string' OR COALESCE(p->>k,'')='')
  OR jsonb_typeof(p->'actorContext') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p->'actorContext'->'actor') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p->'actorContext'->'tenant') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p->'actorContext'->'actionContext') IS DISTINCT FROM 'object'
  OR COALESCE(p->'actorContext'->'actionContext'->>'requestId','')=''
  OR COALESCE(p->'actorContext'->'actor'->>'actorType','') NOT IN ('user','agent')
  OR jsonb_typeof(p->'actorContext'->'actor'->'actorId') IS DISTINCT FROM 'string'
  OR (p->'actorContext'->'actor'->>'actorType'='user'
    AND p->'actorContext'->'actor'->>'actorId' IS DISTINCT FROM s->>'principalId')
  OR (p->'actorContext'->'actor'->>'actorType'='agent'
    AND p->'actorContext'->'actor'->>'actorId' IS DISTINCT FROM p->>'agentId')
  OR (p->'actorContext'->'actionContext'->>'effectiveUserId' IS NOT NULL
    AND p->'actorContext'->'actionContext'->>'effectiveUserId' IS DISTINCT FROM s->>'principalId')
  OR (p->>'principalUserId' IS NOT NULL AND p->>'principalUserId' IS DISTINCT FROM s->>'principalId')
  OR p->'actorContext'->'tenant'->>'organizationId' IS DISTINCT FROM s->>'organizationId'
  OR (p->'actorContext'->'tenant'->>'teamId' IS NOT NULL
    AND p->'actorContext'->'tenant'->>'teamId' IS DISTINCT FROM s->>'teamId') THEN
  RAISE EXCEPTION 'Original executable grammar refused' USING ERRCODE='42501'; END IF;
 SELECT a.id AS agent_id,c.id AS channel_id,c.project_id,r.id AS run_id,r.trigger_id,(p->>'taskId')::uuid AS task_id,r.thread_id,
  encode(public.digest(r.executor_token::text,'sha256'),'hex') AS executor_digest INTO parents
 FROM public.runs r JOIN public.tasks t ON t.id=(p->>'taskId')::uuid AND t.run_id=r.id AND t.agent_id=r.agent_id
  JOIN public.agents a ON a.id=r.agent_id JOIN public.threads h ON h.id=r.thread_id
  JOIN public.channels c ON c.id=h.channel_id JOIN public.projects j ON j.id=c.project_id
 WHERE r.id=(p->>'runId')::uuid AND r.agent_id=(p->>'agentId')::uuid AND r.thread_id=(p->>'threadId')::uuid
  AND r.organization_id::text=s->>'organizationId' AND r.team_id::text=s->>'teamId'
  AND r.isolation_state='active' AND r.status='running' AND r.cancel_requested_at IS NULL
  AND r.executor_token IS NOT NULL AND (r.principal_user_id IS NULL OR r.principal_user_id::text=s->>'principalId')
  AND t.organization_id=r.organization_id AND t.team_id=r.team_id AND t.isolation_state='active'
  AND (t.project_id IS NULL OR t.project_id=c.project_id)
  AND a.organization_id=r.organization_id AND a.team_id=r.team_id AND a.isolation_state='active' AND a.deleted_at IS NULL
  AND h.organization_id=r.organization_id AND h.team_id=r.team_id AND h.isolation_state='active'
  AND c.organization_id=r.organization_id AND c.team_id=r.team_id AND c.isolation_state='active'
  AND c.deleted_at IS NULL AND c.archived_at IS NULL AND j.deleted_at IS NULL AND j.isolation_state='active'
  AND j.organization_id=r.organization_id AND j.team_id=r.team_id
  AND (p->'actorContext'->'tenant'->>'projectId' IS NULL
    OR p->'actorContext'->'tenant'->>'projectId'=j.id::text)
  AND (p->'actorContext'->'tenant'->>'channelId' IS NULL
    OR p->'actorContext'->'tenant'->>'channelId'=c.id::text)
  AND CASE WHEN installed->>'authorityKind'='job_claim'
   THEN security.private_pa_runs_visible(r.id) AND security.private_pa_tasks_visible(t.id)
   ELSE security.original_notification_parent_visible('Run',r.id)
    AND security.original_notification_parent_visible('Task',t.id) END
  AND EXISTS(WITH RECURSIVE ancestry AS (
   SELECT a.id,a.parent_agent_id,ARRAY[a.id] AS seen
   UNION ALL SELECT parent.id,parent.parent_agent_id,x.seen||parent.id FROM ancestry x
    JOIN public.agents parent ON parent.id=x.parent_agent_id WHERE cardinality(x.seen)<16
     AND NOT parent.id=ANY(x.seen) AND parent.organization_id=r.organization_id AND parent.team_id=r.team_id
     AND parent.isolation_state='active' AND parent.deleted_at IS NULL)
   SELECT 1 FROM ancestry x JOIN public.agent_bindings b ON b.agent_id=x.id AND b.channel_id=c.id
    WHERE b.organization_id=r.organization_id AND b.team_id=r.team_id AND b.isolation_state='active') FOR UPDATE OF r,t,a,h,c,j;
 IF parents.run_id IS NULL OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original executable ancestry refused' USING ERRCODE='42501'; END IF;

 WITH RECURSIVE ancestry AS (
  SELECT a.id,a.parent_agent_id,ARRAY[a.id] AS seen FROM public.agents a WHERE a.id=parents.agent_id
  UNION ALL SELECT a.id,a.parent_agent_id,x.seen||a.id FROM ancestry x JOIN public.agents a ON a.id=x.parent_agent_id
   WHERE cardinality(x.seen)<16 AND NOT a.id=ANY(x.seen)
    AND a.organization_id=original_claim.organization_id AND a.team_id=original_claim.team_id
    AND a.isolation_state='active' AND a.deleted_at IS NULL)
 SELECT array_agg(id ORDER BY id) INTO ancestor_ids FROM ancestry;
 PERFORM 1 FROM public.agents WHERE id=ANY(ancestor_ids) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.agent_bindings WHERE agent_id=ANY(ancestor_ids) AND channel_id=parents.channel_id
  AND organization_id=original_claim.organization_id AND team_id=original_claim.team_id
  AND isolation_state='active' ORDER BY id FOR UPDATE;
 IF NOT FOUND OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original executable binding retired' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.channel_members WHERE channel_id=parents.channel_id
  AND organization_id=original_claim.organization_id AND team_id=original_claim.team_id
  AND isolation_state='active' ORDER BY id FOR UPDATE;
 IF retain_notification_origin IS DISTINCT FROM true THEN
 RETURN jsonb_build_object('agentId',parents.agent_id,'channelId',parents.channel_id,'projectId',parents.project_id,
  'runId',parents.run_id,'triggerId',parents.trigger_id,'taskId',parents.task_id,'threadId',parents.thread_id,
  'executorDigest',parents.executor_digest);
 END IF;
 RETURN jsonb_build_object('agentId',parents.agent_id,'channelId',parents.channel_id,'projectId',parents.project_id,
  'runId',parents.run_id,'triggerId',parents.trigger_id,'taskId',parents.task_id,'threadId',parents.thread_id,
  'executorDigest',parents.executor_digest,'_origin',jsonb_build_object(
'agent_bindings',(SELECT jsonb_agg(jsonb_build_array(x."agent_id",x."channel_id",x."id",x."isolation_state",x."organization_id",x."principal_user_id",x."team_id") ORDER BY x.id) FROM public.agent_bindings x WHERE x.agent_id=ANY(ancestor_ids) AND x.channel_id=parents.channel_id),
'agents',(SELECT jsonb_agg(jsonb_build_array(x."agent_kind",x."avatar_attachment_id",x."deleted_at",x."id",x."isolation_state",x."local_inference_binding_id",x."model_subscription_id",x."organization_id",x."owner_user_id",x."parent_agent_id",x."project_id",x."routing_profile_id",x."system_slug",x."team_id",x."visibility") ORDER BY x.id) FROM public.agents x WHERE x.id=ANY(ancestor_ids)),
'channel_members',(SELECT jsonb_agg(jsonb_build_array(x."channel_id",x."id",x."isolation_state",x."organization_id",x."role",x."team_id",x."user_id") ORDER BY x.id) FROM public.channel_members x WHERE x.channel_id=parents.channel_id),
'channels',(SELECT jsonb_agg(jsonb_build_array(x."archived_at",x."deleted_at",x."dm_key",x."id",x."isolation_state",x."organization_id",x."project_id",x."system_channel_type",x."team_id",x."type",x."visibility") ORDER BY x.id) FROM public.channels x WHERE x.id=parents.channel_id),
'projects',(SELECT jsonb_agg(jsonb_build_array(x."avatar_attachment_id",x."deleted_at",x."id",x."isolation_state",x."organization_id",x."team_id",x."visibility") ORDER BY x.id) FROM public.projects x WHERE x.id=parents.project_id),
'runs',(SELECT jsonb_agg(jsonb_build_array(x."agent_id",x."cancel_requested_at",x."cancel_requested_by_user_id",x."continuation_of_run_id",x."delegation_invocation_id",x."delegation_root_run_id",x."id",x."inference_resource_admission_id",x."isolation_state",x."local_inference_binding_id",x."local_inference_host_id",x."model_subscription_id",x."organization_id",x."outcome_job_id",x."outcome_profile_revision_id",x."principal_user_id",x."reply_root_message_id",x."restart_of_run_id",x."status",x."team_id",x."thread_id",x."trigger_delivery_id",x."trigger_id",x."trigger_message_id") ORDER BY x.id) FROM public.runs x WHERE x.id=parents.run_id),
'tasks',(SELECT jsonb_agg(jsonb_build_array(x."agent_id",x."assignee_agent_id",x."assignee_user_id",x."board_id",x."created_by_user_id",x."id",x."isolation_state",x."iteration_id",x."organization_id",x."owner_user_id",x."parent_task_id",x."project_id",x."run_id",x."team_id",x."type_id") ORDER BY x.id) FROM public.tasks x WHERE x.id=parents.task_id),
'threads',(SELECT jsonb_agg(jsonb_build_array(x."agent_id",x."channel_id",x."id",x."isolation_state",x."organization_id",x."started_by_user_id",x."team_id") ORDER BY x.id) FROM public.threads x WHERE x.id=parents.thread_id),
'queuePayloadDigest',encode(public.digest(p::text,'sha256'),'hex')));
END $execution$;

ALTER FUNCTION security.mcp_original_execution_projection_for_purpose(uuid,text,boolean) OWNER TO nessie_mcp_execution_projection_owner;

REVOKE ALL ON FUNCTION security.mcp_original_execution_projection_for_purpose(uuid,text,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION security.mcp_original_execution_projection_for_claim(original_claim_id uuid,original_claim_fence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
BEGIN
 RETURN security.mcp_original_execution_projection_for_purpose(original_claim_id,original_claim_fence,false);
END $execution$;

CREATE OR REPLACE FUNCTION security.capture_original_notification_execution_origin() RETURNS boolean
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
  parents:=security.mcp_original_execution_projection_for_purpose((s->>'authorityRef')::uuid,s->>'authorityFence',true); END IF;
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

CREATE OR REPLACE FUNCTION security.lock_original_notification_execution(receipt_id uuid,receipt_fence text) RETURNS boolean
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
 parents:=security.mcp_original_execution_projection_for_purpose((r.request_control->>'authorityRef')::uuid,
  r.request_control->>'authorityFence',true);
 RETURN origin.native_parents=parents;
END $parents$;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('mcp_original_execution_projection_for_purpose');

UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('mcp_original_execution_projection_for_claim','capture_original_notification_execution_origin','lock_original_notification_execution') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
