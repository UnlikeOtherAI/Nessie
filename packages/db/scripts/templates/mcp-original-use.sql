-- An ordinary scoped content read, reduced to exact canonical IDs. The
-- metadata owner receives no queue payload or private content column grant.
CREATE FUNCTION security.mcp_original_execution_context() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
DECLARE s jsonb:=security.require_team_scope(); p jsonb; actor uuid; parents record;
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original executable claim required' USING ERRCODE='42501'; END IF;
 SELECT payload,authorizer_user_id INTO p,actor FROM public.queue_jobs
  WHERE claim_receipt_id=(s->>'authorityRef')::uuid AND claim_fence=s->>'authorityFence'
   AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
   AND status='processing' AND locked_until>clock_timestamp() AND topic='run.execute'
   AND source_authority_ref::text=s->>'sourceAuthorityRef' AND source_authority_fence=s->>'sourceAuthorityFence';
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
  AND security.private_pa_runs_visible(r.id) AND security.private_pa_tasks_visible(t.id)
  AND EXISTS(WITH RECURSIVE ancestry AS (
   SELECT a.id,a.parent_agent_id,ARRAY[a.id] AS seen
   UNION ALL SELECT parent.id,parent.parent_agent_id,x.seen||parent.id FROM ancestry x
    JOIN public.agents parent ON parent.id=x.parent_agent_id WHERE cardinality(x.seen)<16
     AND NOT parent.id=ANY(x.seen) AND parent.organization_id=r.organization_id AND parent.team_id=r.team_id
     AND parent.isolation_state='active' AND parent.deleted_at IS NULL)
   SELECT 1 FROM ancestry x JOIN public.agent_bindings b ON b.agent_id=x.id AND b.channel_id=c.id
    WHERE b.organization_id=r.organization_id AND b.team_id=r.team_id AND b.isolation_state='active') FOR SHARE OF r;
 IF parents.run_id IS NULL OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original executable ancestry refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('agentId',parents.agent_id,'channelId',parents.channel_id,'projectId',parents.project_id,
  'runId',parents.run_id,'triggerId',parents.trigger_id,'taskId',parents.task_id,'threadId',parents.thread_id,
  'executorDigest',parents.executor_digest);
END $execution$;
ALTER FUNCTION security.mcp_original_execution_context() OWNER TO nessie_mcp_execution_projection_owner;
REVOKE ALL ON FUNCTION security.mcp_original_execution_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_original_execution_context() TO nessie_reference_guard_owner;

CREATE FUNCTION security.mcp_selected_original_credential(instance uuid,requested_ref text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $selected$
DECLARE s jsonb:=security.mcp_original_use_source(); i record; selected record; secret record;
 context jsonb; agent uuid; channel uuid; project uuid; valid_api_key boolean;
BEGIN
 SELECT id,organization_id,team_id,catalog_entry_id,scope_type,scope_id,credential_ref INTO i
 FROM public.mcp_server_instances WHERE id=instance AND isolation_state='active'
  AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
  AND security.private_pa_mcp_server_instances_visible(id);
 IF i.id IS NULL THEN RAISE EXCEPTION 'Original MCP instance refused' USING ERRCODE='42501'; END IF;
 SELECT api_key_configuration_valid INTO valid_api_key FROM public.mcp_catalog_entries WHERE id=i.catalog_entry_id;
 IF s->>'authorityKind'='job_claim' THEN
  context:=security.mcp_original_execution_context(); agent:=(context->>'agentId')::uuid;
  channel:=(context->>'channelId')::uuid; project:=(context->>'projectId')::uuid;
 ELSIF i.scope_type='channel' THEN
  channel:=i.scope_id; SELECT project_id INTO project FROM public.channels WHERE id=channel;
 ELSIF i.scope_type='project' THEN project:=i.scope_id; END IF;
 SELECT id,credential_ref,principal_type INTO selected FROM public.mcp_server_credential_overrides
 WHERE instance_id=i.id AND organization_id=i.organization_id AND team_id=i.team_id AND isolation_state='active'
  AND ((principal_type='user' AND principal_id::text=s->>'principalId') OR (valid_api_key AND (
   (principal_type='agent' AND principal_id=agent) OR (principal_type='channel' AND principal_id=channel)
   OR (principal_type='team' AND principal_id=i.team_id) OR (principal_type='project' AND principal_id=project)
   OR (principal_type='organization' AND principal_id=i.organization_id))))
 ORDER BY CASE principal_type WHEN 'user' THEN 1 WHEN 'agent' THEN 2 WHEN 'channel' THEN 3
  WHEN 'team' THEN 4 WHEN 'project' THEN 5 WHEN 'organization' THEN 6 END LIMIT 1;
 IF selected.id IS NULL AND i.scope_type<>'user' AND NOT COALESCE(valid_api_key,false) THEN
  RAISE EXCEPTION 'Personal override required' USING ERRCODE='42501'; END IF;
 IF requested_ref IS DISTINCT FROM COALESCE(selected.credential_ref,i.credential_ref) THEN
  RAISE EXCEPTION 'Actual credential selection required' USING ERRCODE='42501'; END IF;
 SELECT t.ref,t.credential_mint_id,t.credential_epoch,t.owner_user_id,t.credential_audience,t.credential_placement_id
 INTO secret FROM public.mcp_oauth_secret t JOIN security.mcp_credential_origins o ON o.ref=t.ref
  AND o.mint_id=t.credential_mint_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
  AND o.owner_user_id=t.owner_user_id WHERE t.ref=requested_ref AND t.isolation_state='active'
  AND t.organization_id=i.organization_id AND t.team_id=i.team_id AND t.credential_epoch IS NOT NULL
  AND security.mcp_secret_visible(t.ref)
  AND ((t.credential_audience='private' AND t.owner_user_id::text=s->>'principalId'
   AND (i.scope_type='user' AND i.scope_id=t.owner_user_id OR selected.principal_type='user'))
   OR (t.credential_audience='mcp_api_key' AND t.credential_placement_id=i.id AND valid_api_key
    AND i.scope_type NOT IN ('user','system')));
 IF secret.ref IS NULL THEN RAISE EXCEPTION 'Original credential audience refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('credentialMintId',secret.credential_mint_id,'credentialEpoch',secret.credential_epoch,
  'credentialOwnerId',secret.owner_user_id,'credentialAudience',secret.credential_audience,
  'credentialPlacementId',secret.credential_placement_id,'selectionKind',CASE WHEN selected.id IS NULL THEN 'instance_default'
   WHEN selected.principal_type='user' THEN 'user_override' ELSE 'principal_override' END,
  'selectionId',selected.id,'execution',context);
END $selected$;

CREATE FUNCTION security.capture_original_mcp_credential_use(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb; selected jsonb; receipt_id uuid:=gen_random_uuid(); trigger_id uuid:=(input->>'triggerId')::uuid;
 trigger_row public.agent_triggers; grant_row record;
BEGIN
 IF jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['instanceId','credentialRef']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE k NOT IN ('instanceId','credentialRef','triggerId')) THEN
  RAISE EXCEPTION 'Closed MCP use capture required' USING ERRCODE='42501'; END IF;
 s:=security.mcp_original_use_source();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 s:=security.mcp_original_use_source();
 selected:=security.mcp_selected_original_credential((input->>'instanceId')::uuid,input->>'credentialRef');
 s:=security.mcp_original_use_source();
 IF trigger_id IS NOT NULL THEN
  SELECT id,source_authority_ref,source_authority_fence,source_authority_generation,health_revision
  INTO trigger_row.id,trigger_row.source_authority_ref,trigger_row.source_authority_fence,
   trigger_row.source_authority_generation,trigger_row.health_revision
  FROM public.agent_triggers WHERE id=trigger_id AND organization_id::text=s->>'organizationId'
   AND team_id::text=s->>'teamId' AND isolation_state='active' AND security.private_pa_agent_triggers_visible(id);
  SELECT id,grant_fence INTO grant_row FROM security.source_authority_grants
   WHERE id=trigger_row.source_authority_ref AND grant_fence=trigger_row.source_authority_fence
    AND mode='configured' AND source_kind='agent_trigger' AND source_ref=trigger_id
    AND source_generation=trigger_row.source_authority_generation AND principal_kind='user'
    AND principal_id=s->>'principalId' AND authorizer_user_id::text=s->>'principalId'
    AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
    AND subject_version::text=s->>'subjectVersion' AND revoked_at IS NULL
    AND security.source_authority_active(id,grant_fence,organization_id,team_id,principal_kind,principal_id,subject_version::text);
  IF grant_row.id IS NULL OR (s->>'authorityKind'='job_claim' AND (
   selected->'execution'->>'triggerId' IS DISTINCT FROM trigger_id::text
   OR s->>'sourceAuthorityRef' IS DISTINCT FROM grant_row.id::text
   OR s->>'sourceAuthorityFence' IS DISTINCT FROM grant_row.grant_fence)) THEN
   RAISE EXCEPTION 'Original configured trigger required' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO security.mcp_credential_use_receipts(id,organization_id,team_id,effective_user_id,
  original_authority_kind,original_authority_ref,original_authority_fence,subject_version,
  source_authority_ref,source_authority_fence,source_kind,source_ref,source_generation,uoa_subject,uoa_token_version,
  instance_id,credential_ref,credential_mint_id,credential_epoch,credential_owner_id,credential_audience,
  credential_placement_id,selection_kind,selection_id,trigger_id,trigger_authority_ref,trigger_authority_fence,
  trigger_generation,trigger_health_revision,execution_run_id,execution_token_digest,expires_at)
 VALUES(receipt_id,(s->>'organizationId')::uuid,(s->>'teamId')::uuid,(s->>'principalId')::uuid,
  s->>'authorityKind',(s->>'authorityRef')::uuid,s->>'authorityFence',(s->>'subjectVersion')::bigint,
  (s->>'sourceAuthorityRef')::uuid,s->>'sourceAuthorityFence',s->>'sourceKind',(s->>'sourceRef')::uuid,
  (s->>'sourceGeneration')::bigint,s->>'uoaSubject',(s->>'uoaTokenVersion')::bigint,
  (input->>'instanceId')::uuid,input->>'credentialRef',(selected->>'credentialMintId')::uuid,
  (selected->>'credentialEpoch')::uuid,(selected->>'credentialOwnerId')::uuid,selected->>'credentialAudience',
  (selected->>'credentialPlacementId')::uuid,selected->>'selectionKind',(selected->>'selectionId')::uuid,
  trigger_id,trigger_row.source_authority_ref,trigger_row.source_authority_fence,
  trigger_row.source_authority_generation,trigger_row.health_revision,(selected->'execution'->>'runId')::uuid,
  selected->'execution'->>'executorDigest',clock_timestamp()+interval '5 minutes');
 RETURN jsonb_build_object('useReceiptId',receipt_id,'instanceId',input->>'instanceId','credentialRef',input->>'credentialRef',
  'credentialMintId',selected->>'credentialMintId','credentialEpoch',selected->>'credentialEpoch','triggerId',trigger_id);
END $capture$;

CREATE FUNCTION security.original_mcp_use_receipt(target uuid) RETURNS security.mcp_credential_use_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $receipt$
DECLARE s jsonb:=security.mcp_original_use_source(); r security.mcp_credential_use_receipts; selected jsonb;
BEGIN
 SELECT * INTO r FROM security.mcp_credential_use_receipts WHERE id=target
  AND organization_id::text=s->>'organizationId' AND team_id::text=s->>'teamId'
  AND effective_user_id::text=s->>'principalId' AND original_authority_kind=s->>'authorityKind'
  AND original_authority_ref::text=s->>'authorityRef' AND original_authority_fence=s->>'authorityFence'
  AND subject_version::text=s->>'subjectVersion' AND expires_at>clock_timestamp()
  AND source_authority_ref IS NOT DISTINCT FROM (s->>'sourceAuthorityRef')::uuid
  AND source_authority_fence IS NOT DISTINCT FROM s->>'sourceAuthorityFence'
  AND uoa_subject IS NOT DISTINCT FROM s->>'uoaSubject'
  AND uoa_token_version IS NOT DISTINCT FROM (s->>'uoaTokenVersion')::bigint;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Original MCP receipt refused' USING ERRCODE='42501'; END IF;
 selected:=security.mcp_selected_original_credential(r.instance_id,r.credential_ref);
 s:=security.mcp_original_use_source();
 IF r.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original MCP receipt expired after lock' USING ERRCODE='42501'; END IF;
 IF r.credential_mint_id::text IS DISTINCT FROM selected->>'credentialMintId'
  OR r.credential_epoch::text IS DISTINCT FROM selected->>'credentialEpoch'
  OR r.credential_audience IS DISTINCT FROM selected->>'credentialAudience'
  OR r.credential_placement_id IS DISTINCT FROM (selected->>'credentialPlacementId')::uuid
  OR r.selection_kind IS DISTINCT FROM selected->>'selectionKind'
  OR r.selection_id IS DISTINCT FROM (selected->>'selectionId')::uuid
  OR r.execution_run_id IS DISTINCT FROM (selected->'execution'->>'runId')::uuid
  OR r.execution_token_digest IS DISTINCT FROM selected->'execution'->>'executorDigest' THEN
  RAISE EXCEPTION 'Original selected credential changed' USING ERRCODE='42501'; END IF;
 IF r.trigger_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.agent_triggers t
  WHERE t.id=r.trigger_id AND t.organization_id=r.organization_id AND t.team_id=r.team_id
   AND t.isolation_state='active' AND t.source_authority_ref=r.trigger_authority_ref
   AND t.source_authority_fence=r.trigger_authority_fence AND (
    (t.enabled AND t.status::text='active' AND t.source_authority_generation=r.trigger_generation
      AND t.health_revision=r.trigger_health_revision) OR EXISTS(
     SELECT 1 FROM security.mcp_health_terminal_permits p WHERE p.backend_pid=pg_backend_pid()
      AND p.full_xid=pg_current_xact_id() AND p.use_receipt_id=r.id AND p.expires_at>clock_timestamp()
      AND p.paused_at IS NOT NULL AND p.final_generation=t.source_authority_generation
      AND p.final_health_revision=t.health_revision AND NOT t.enabled
      AND t.status::text='needs_reauthorization' AND t.health_reason='connector_credential_rejected'))) THEN
  RAISE EXCEPTION 'Original trigger revision changed' USING ERRCODE='42501'; END IF;
 RETURN r;
END $receipt$;
CREATE FUNCTION security.assert_original_mcp_credential_use(target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $assert$
BEGIN
 PERFORM security.original_mcp_use_receipt(target); RETURN true;
END $assert$;
