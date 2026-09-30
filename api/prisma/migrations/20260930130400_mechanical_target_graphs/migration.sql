CREATE FUNCTION security.mechanical_scope_target() RETURNS security.sweep_target_refs
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $target$
DECLARE scope jsonb := security.verified_scope(); target security.sweep_target_refs;
BEGIN
 IF scope IS NULL OR scope->>'scopeMode'<>'mechanical' OR scope->>'principalKind'<>'service'
  OR scope->>'authorityKind'<>'sweep_claim' THEN RETURN NULL; END IF;
 SELECT r.* INTO target FROM security.sweep_target_refs r WHERE r.id=(scope->>'sweepTargetId')::uuid
  AND r.organization_id=(scope->>'organizationId')::uuid AND r.team_id=(scope->>'teamId')::uuid
  AND r.revision=scope->>'sweepTargetRevision' AND r.kind=scope->>'sweepKind'
  AND r.source_variant=scope->>'sweepSourceVariant';
 RETURN target;
END $target$;
CREATE OR REPLACE FUNCTION security.sweep_row_permitted(
 target_table text,row_metadata jsonb,operation text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $graph$
DECLARE target security.sweep_target_refs := security.mechanical_scope_target();
BEGIN
 IF target.id IS NULL OR row_metadata->>'organization_id'<>target.organization_id::text
  OR row_metadata->>'team_id'<>target.team_id::text THEN RETURN false; END IF;
 IF target.kind=ANY(ARRAY['api_approval_expiry','api_agent_card_expiry','api_push_presence_expiry','api_local_inference_expiry','reconcile_protected_grants','reconcile_pa_grants']::text[]) THEN
  IF to_regprocedure('security.api_mechanical_row_permitted(jsonb,text,text,jsonb)') IS NULL THEN RETURN false; END IF;
  IF NOT COALESCE(security.api_mechanical_row_permitted(to_jsonb(target),target_table,operation,row_metadata),false)
   THEN RETURN false; END IF;
 END IF;
 IF target.kind='executor_status_expiry' AND target.source_variant='primary' THEN
 IF target_table='executors' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='active_call_expiry' AND target.source_variant='primary' THEN
 IF target_table='calls' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='call_invites' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'call_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='channels' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'channel_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='workflow_step_reap' AND target.source_variant='primary' THEN
 IF target_table='workflow_step_runs' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='workflow_runs' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'workflow_run_id'))) THEN RETURN true; END IF;
 IF target_table='workflow_step_runs' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'workflow_run_id')=(target.metadata->>'workflow_run_id'))) THEN RETURN true; END IF;
 IF target_table='workflow_installations' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."workflow_runs" edge0 WHERE edge0."id"::text=(target.metadata->>'workflow_run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."installation_id"::text))) THEN RETURN true; END IF;
 IF target_table='workflow_templates' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."workflow_runs" edge0,public."workflow_installations" edge1 WHERE edge0."id"::text=(target.metadata->>'workflow_run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND edge1."id"::text=(edge0."installation_id"::text) AND edge1.isolation_state='active' AND edge1.organization_id=target.organization_id AND edge1.team_id=target.team_id AND (row_metadata->>'id')=(edge1."workflow_template_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='budget_reservation_settle' AND target.source_variant='primary' THEN
 IF target_table='budget_reservations' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='runs' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'run_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='document_session_reap' AND target.source_variant='primary' THEN
 IF target_table='run_document_sessions' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='runs' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'run_id'))) THEN RETURN true; END IF;
 IF target_table='threads' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'thread_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' THEN
 IF target_table='cloud_browser_sessions' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='cloud_browser_connections' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'connection_id'))) THEN RETURN true; END IF;
 IF target_table='browser_personal_access_grants' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'session_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='agent_browsers' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'agent_browser_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_personal_grant' THEN
 IF target_table='browser_personal_access_grants' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='browser_control_expiry' AND target.source_variant='primary' THEN
 IF target_table='cloud_browser_sessions' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='deleted_agent_browser_reconcile' AND target.source_variant='primary' THEN
 IF target_table='agent_browsers' AND operation=ANY(ARRAY['select','update','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='cloud_browser_sessions' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'agent_browser_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='cloud_browser_connections' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'connection_id'))) THEN RETURN true; END IF;
 IF target_table='agent_browser_logins' AND operation=ANY(ARRAY['delete']::text[]) AND (((row_metadata->>'agent_browser_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='agent_browser_tabs' AND operation=ANY(ARRAY['delete']::text[]) AND (((row_metadata->>'agent_browser_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='mailbox_lease_reclaim' AND target.source_variant='primary' THEN
 IF target_table='agent_mailbox_messages' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='stale_comms_reply' AND target.source_variant='primary' THEN
 IF target_table='comms_messages' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='comms_messages' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'reply_claim_id')=(target.metadata->>'client_request_id'))) THEN RETURN true; END IF;
 IF target_table='comms_messages' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'conversation_id')=(target.metadata->>'conversation_id'))) THEN RETURN true; END IF;
 IF target_table='comms_streams' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'stream_id'))) THEN RETURN true; END IF;
 IF target_table='comms_conversations' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'conversation_id'))) THEN RETURN true; END IF;
 IF target_table='comms_endpoints' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."comms_streams" edge0 WHERE edge0."id"::text=(target.metadata->>'stream_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."endpoint_id"::text))) THEN RETURN true; END IF;
 IF target_table='mailbox_send_actions' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'send_action_id'))) THEN RETURN true; END IF;
 IF target_table='mailbox_send_actions' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."comms_streams" edge1,public."comms_endpoints" edge2 WHERE (row_metadata->>'client_request_id')=(target.metadata->>'client_request_id') AND edge1."id"::text=(target.metadata->>'stream_id') AND edge1.isolation_state='active' AND edge1.organization_id=target.organization_id AND edge1.team_id=target.team_id AND edge2."id"::text=(edge1."endpoint_id"::text) AND edge2.isolation_state='active' AND edge2.organization_id=target.organization_id AND edge2.team_id=target.team_id AND (row_metadata->>'connection_id')=(edge2."mailbox_connection_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='execution_lease_expire' AND target.source_variant='primary' THEN
 IF target_table='execution_leases' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='execution_environment_instances' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'instance_id'))) THEN RETURN true; END IF;
 IF target_table='execution_environment_templates' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."execution_environment_instances" edge0 WHERE edge0."id"::text=(target.metadata->>'instance_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."template_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='deleted_message_embedding' AND target.source_variant='primary' THEN
 IF target_table='message_embeddings' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='messages' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'message_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='deleted_task_embedding' AND target.source_variant='primary' THEN
 IF target_table='task_embeddings' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='tasks' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'task_id'))) THEN RETURN true; END IF;
 IF target_table='projects' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."tasks" edge0 WHERE edge0."id"::text=(target.metadata->>'task_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."project_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='pending_message_embedding' AND target.source_variant='primary' THEN
 IF target_table='messages' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='threads' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'thread_id'))) THEN RETURN true; END IF;
 IF target_table='channels' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."threads" edge0 WHERE edge0."id"::text=(target.metadata->>'thread_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."channel_id"::text))) THEN RETURN true; END IF;
 IF target_table='message_embeddings' AND operation=ANY(ARRAY['select','insert','update']::text[]) AND (((row_metadata->>'message_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='pending_task_embedding' AND target.source_variant='primary' THEN
 IF target_table='tasks' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='projects' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'project_id'))) THEN RETURN true; END IF;
 IF target_table='task_embeddings' AND operation=ANY(ARRAY['select','insert','update']::text[]) AND (((row_metadata->>'task_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='executor_conversation_lease' AND target.source_variant='primary' THEN
 IF target_table='executor_conversation_leases' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='executors' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'executor_id'))) THEN RETURN true; END IF;
 IF target_table='executor_bindings' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'lease_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='executor_conversation_leases' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'executor_id')=(target.metadata->>'executor_id') AND (row_metadata->>'agent_id')=(target.metadata->>'agent_id') AND (row_metadata->>'actor_user_id')=(target.metadata->>'actor_user_id'))) THEN RETURN true; END IF;
 IF target_table='executor_coding_session_close_requests' AND operation=ANY(ARRAY['select','insert']::text[]) AND (((row_metadata->>'executor_id')=(target.metadata->>'executor_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='spreadsheet_idle_compact' AND target.source_variant='primary' THEN
 IF target_table='spreadsheet_heads' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'page_id')=(target.metadata->>'page_id'))) THEN RETURN true; END IF;
 IF target_table='knowledge_pages' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'page_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='spreadsheet_engine_migrate' AND target.source_variant='primary' THEN
 IF target_table='spreadsheet_heads' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'page_id')=(target.metadata->>'page_id'))) THEN RETURN true; END IF;
 IF target_table='knowledge_pages' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'page_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='spreadsheet_journal_prune' AND target.source_variant='primary' THEN
 IF target_table='spreadsheet_heads' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'page_id')=(target.metadata->>'page_id'))) THEN RETURN true; END IF;
 IF target_table='spreadsheet_op_batches' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'page_id')=(target.metadata->>'page_id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='agent_email_retention' AND target.source_variant='primary' THEN
 IF target_table='email_messages' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='execution_lease_renew' AND target.source_variant='primary' THEN
 IF target_table='execution_leases' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='push_claim_expiry' AND target.source_variant='primary' THEN
 IF target_table='push_send_claims' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='dead_queue_job_expire' AND target.source_variant='primary' THEN
 IF target_table='queue_jobs' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_approval_expiry' AND target.source_variant='primary' THEN
 IF target_table='approval_requests' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='runs' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'run_id'))) THEN RETURN true; END IF;
 IF target_table='agents' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'agent_id'))) THEN RETURN true; END IF;
 IF target_table='tasks' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'run_id')=(target.metadata->>'run_id'))) THEN RETURN true; END IF;
 IF target_table='threads' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."runs" edge0 WHERE edge0."id"::text=(target.metadata->>'run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."thread_id"::text))) THEN RETURN true; END IF;
 IF target_table='run_basis_scopes' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'run_id')=(target.metadata->>'run_id'))) THEN RETURN true; END IF;
 IF target_table='messages' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."runs" edge0 WHERE edge0."id"::text=(target.metadata->>'run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."reply_root_message_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='primary' THEN
 IF target_table='agent_cards' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='temporary_login' THEN
 IF target_table='agent_cards' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='runs' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'wait_run_id'))) THEN RETURN true; END IF;
 IF target_table='browser_personal_access_grants' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'run_id')=(target.metadata->>'wait_run_id'))) THEN RETURN true; END IF;
 IF target_table='cloud_browser_sessions' AND operation=ANY(ARRAY['select','update']::text[]) AND (EXISTS(SELECT 1 FROM public."browser_personal_access_grants" edge0 WHERE edge0."run_id"::text=(target.metadata->>'wait_run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."session_id"::text))) THEN RETURN true; END IF;
 IF target_table='cloud_browser_connections' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."browser_personal_access_grants" edge0,public."cloud_browser_sessions" edge1 WHERE edge0."run_id"::text=(target.metadata->>'wait_run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND edge1."id"::text=(edge0."session_id"::text) AND edge1.isolation_state='active' AND edge1.organization_id=target.organization_id AND edge1.team_id=target.team_id AND (row_metadata->>'id')=(edge1."connection_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_push_presence_expiry' AND target.source_variant='primary' THEN
 IF target_table='user_push_surface_presence' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_local_inference_expiry' AND target.source_variant='primary' THEN
 IF target_table='local_inference_attempts' AND operation=ANY(ARRAY['select','update']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_local_inference_expiry' AND target.source_variant='terminal_attempt' THEN
 IF target_table='local_inference_attempts' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='local_inference_frames' AND operation=ANY(ARRAY['delete']::text[]) AND (((row_metadata->>'attempt_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='api_local_inference_expiry' AND target.source_variant='acknowledged_frame' THEN
 IF target_table='local_inference_frames' AND operation=ANY(ARRAY['select','delete']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
IF target.kind='reconcile_protected_grants' AND target.source_variant='primary' THEN
 IF target_table='agents' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='tool_grants' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'agent_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='tool_registry_entries' AND operation=ANY(ARRAY['select']::text[]) AND (EXISTS(SELECT 1 FROM public."tool_grants" edge0 WHERE edge0."agent_id"::text=(target.metadata->>'id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (row_metadata->>'id')=(edge0."tool_id"::text))) THEN RETURN true; END IF;
END IF;
IF target.kind='reconcile_pa_grants' AND target.source_variant='primary' THEN
 IF target_table='agents' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
 IF target_table='tool_grants' AND operation=ANY(ARRAY['select']::text[]) AND (((row_metadata->>'agent_id')=(target.metadata->>'id'))) THEN RETURN true; END IF;
END IF;
 RETURN false;
END $graph$;
CREATE OR REPLACE FUNCTION security.scope_row_permitted(target_table text,row_metadata jsonb,operation text)
 RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $scope$
DECLARE scope jsonb := security.verified_scope();
BEGIN
 IF scope IS NULL THEN RETURN false; END IF;
 IF scope->>'scopeMode'='mechanical' THEN
  -- Mechanical queue children are closed until their distinct topic/sink guard exists.
  IF scope->>'authorityKind'<>'sweep_claim' OR scope->>'principalKind'<>'service' THEN RETURN false; END IF;
  RETURN security.sweep_row_permitted(target_table,row_metadata,operation);
 END IF;
 IF scope->>'authorityKind'='sweep_claim' THEN
  RETURN scope->>'scopeMode'='configured' AND scope->>'principalKind'='user';
 END IF;
 RETURN true;
END $scope$;
CREATE FUNCTION security.mechanical_update_permitted(target_table text,old_row jsonb,new_row jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $change$
DECLARE target security.sweep_target_refs := security.mechanical_scope_target(); permitted boolean := false;
BEGIN
 IF target.id IS NULL THEN RETURN false; END IF;
 IF target.kind='executor_status_expiry' AND target.source_variant='primary' AND target_table='executors' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','status_detail','updated_at']::text[]=new_row-ARRAY['status','status_detail','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='active_call_expiry' AND target.source_variant='primary' AND target_table='calls' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','ended_at','revision']::text[]=new_row-ARRAY['status','ended_at','revision']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='workflow_step_reap' AND target.source_variant='primary' AND target_table='workflow_step_runs' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','output','error_message','finished_at','lease_owner_id','lease_expires_at','deadline_at','updated_at']::text[]=new_row-ARRAY['status','output','error_message','finished_at','lease_owner_id','lease_expires_at','deadline_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='workflow_step_reap' AND target.source_variant='primary' AND target_table='workflow_runs' AND (((old_row->>'id')=(target.metadata->>'workflow_run_id'))) THEN
 IF old_row-ARRAY['status','summary','finished_at','updated_at']::text[]=new_row-ARRAY['status','summary','finished_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='workflow_step_reap' AND target.source_variant='primary' AND target_table='workflow_step_runs' AND (((old_row->>'workflow_run_id')=(target.metadata->>'workflow_run_id'))) THEN
 IF old_row-ARRAY['status','finished_at','updated_at']::text[]=new_row-ARRAY['status','finished_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='document_session_reap' AND target.source_variant='primary' AND target_table='run_document_sessions' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','error_reason','finished_at','updated_at']::text[]=new_row-ARRAY['status','error_reason','finished_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' AND target_table='cloud_browser_sessions' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','connect_capability_ciphertext','origin_gate','ended_at','released_by','last_error','updated_at']::text[]=new_row-ARRAY['status','connect_capability_ciphertext','origin_gate','ended_at','released_by','last_error','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' AND target_table='browser_personal_access_grants' AND (((old_row->>'session_id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','revoked_at','updated_at']::text[]=new_row-ARRAY['status','revoked_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_personal_grant' AND target_table='browser_personal_access_grants' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','revoked_at','updated_at']::text[]=new_row-ARRAY['status','revoked_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='deleted_agent_browser_reconcile' AND target.source_variant='primary' AND target_table='agent_browsers' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','last_error','updated_at']::text[]=new_row-ARRAY['status','last_error','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='mailbox_lease_reclaim' AND target.source_variant='primary' AND target_table='agent_mailbox_messages' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','claimed_at','visible_at','updated_at']::text[]=new_row-ARRAY['status','claimed_at','visible_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_messages' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['delivery_state','send_action_id','rfc_message_id','provider_message_id','delivery_error_code']::text[]=new_row-ARRAY['delivery_state','send_action_id','rfc_message_id','provider_message_id','delivery_error_code']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_messages' AND (((old_row->>'reply_claim_id')=(target.metadata->>'client_request_id'))) THEN
 IF old_row-ARRAY['reply_claim_id','replied_at']::text[]=new_row-ARRAY['reply_claim_id','replied_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_streams' AND (((old_row->>'id')=(target.metadata->>'stream_id'))) THEN
 IF old_row-ARRAY['send_claim_id','send_claimed_at','send_claim_fence_revision','updated_at']::text[]=new_row-ARRAY['send_claim_id','send_claimed_at','send_claim_fence_revision','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_conversations' AND (((old_row->>'id')=(target.metadata->>'conversation_id'))) THEN
 IF old_row-ARRAY['state','oldest_needs_reply_at','latest_message_at','resolution_outcome','revision','updated_at']::text[]=new_row-ARRAY['state','oldest_needs_reply_at','latest_message_at','resolution_outcome','revision','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='execution_lease_expire' AND target.source_variant='primary' AND target_table='execution_leases' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','completed_at','updated_at']::text[]=new_row-ARRAY['status','completed_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='execution_lease_expire' AND target.source_variant='primary' AND target_table='execution_environment_instances' AND (((old_row->>'id')=(target.metadata->>'instance_id'))) THEN
 IF old_row-ARRAY['status','error_message','last_heartbeat_at','updated_at']::text[]=new_row-ARRAY['status','error_message','last_heartbeat_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='pending_message_embedding' AND target.source_variant='primary' AND target_table='message_embeddings' AND (((old_row->>'message_id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['content_hash','embedding','embedding_model','dims','status','last_error','updated_at']::text[]=new_row-ARRAY['content_hash','embedding','embedding_model','dims','status','last_error','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='pending_task_embedding' AND target.source_variant='primary' AND target_table='task_embeddings' AND (((old_row->>'task_id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['content_hash','embedding','embedding_model','dims','status','last_error','updated_at']::text[]=new_row-ARRAY['content_hash','embedding','embedding_model','dims','status','last_error','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='executor_conversation_lease' AND target.source_variant='primary' AND target_table='executor_conversation_leases' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['ended_at','ended_by_user_id','ended_reason']::text[]=new_row-ARRAY['ended_at','ended_by_user_id','ended_reason']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='agent_email_retention' AND target.source_variant='primary' AND target_table='email_messages' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['s3_object_key','delivery_state']::text[]=new_row-ARRAY['s3_object_key','delivery_state']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='execution_lease_renew' AND target.source_variant='primary' AND target_table='execution_leases' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['expires_at','updated_at']::text[]=new_row-ARRAY['expires_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='dead_queue_job_expire' AND target.source_variant='primary' AND target_table='queue_jobs' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','error_message','locked_until']::text[]=new_row-ARRAY['status','error_message','locked_until']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_approval_expiry' AND target.source_variant='primary' AND target_table='approval_requests' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_approval_expiry' AND target.source_variant='primary' AND target_table='runs' AND (((old_row->>'id')=(target.metadata->>'run_id'))) THEN
 IF old_row-ARRAY['status','finished_at']::text[]=new_row-ARRAY['status','finished_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_approval_expiry' AND target.source_variant='primary' AND target_table='agents' AND (((old_row->>'id')=(target.metadata->>'agent_id'))) THEN
 IF old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_approval_expiry' AND target.source_variant='primary' AND target_table='tasks' AND (((old_row->>'run_id')=(target.metadata->>'run_id'))) THEN
 IF old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='primary' AND target_table='agent_cards' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='temporary_login' AND target_table='agent_cards' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='temporary_login' AND target_table='runs' AND (((old_row->>'id')=(target.metadata->>'wait_run_id'))) THEN
 IF old_row-ARRAY['status','finished_at']::text[]=new_row-ARRAY['status','finished_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='temporary_login' AND target_table='browser_personal_access_grants' AND (((old_row->>'run_id')=(target.metadata->>'wait_run_id'))) THEN
 IF old_row-ARRAY['status','revoked_at','updated_at']::text[]=new_row-ARRAY['status','revoked_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_agent_card_expiry' AND target.source_variant='temporary_login' AND target_table='cloud_browser_sessions' AND (EXISTS(SELECT 1 FROM public."browser_personal_access_grants" edge0 WHERE edge0."run_id"::text=(target.metadata->>'wait_run_id') AND edge0.isolation_state='active' AND edge0.organization_id=target.organization_id AND edge0.team_id=target.team_id AND (old_row->>'id')=(edge0."session_id"::text))) THEN
 IF old_row-ARRAY['status','ended_at','released_by','connect_capability_ciphertext','origin_gate','updated_at']::text[]=new_row-ARRAY['status','ended_at','released_by','connect_capability_ciphertext','origin_gate','updated_at']::text[] THEN permitted := true; END IF;
END IF;
IF target.kind='api_local_inference_expiry' AND target.source_variant='primary' AND target_table='local_inference_attempts' AND (((old_row->>'id')=(target.metadata->>'id'))) THEN
 IF old_row-ARRAY['state','failure_reason','terminal_at','updated_at']::text[]=new_row-ARRAY['state','failure_reason','terminal_at','updated_at']::text[] THEN permitted := true; END IF;
END IF;
 IF target.kind='execution_lease_renew' AND target_table='execution_leases' THEN
  permitted := permitted AND old_row->>'status'='acknowledged' AND new_row->>'status'='acknowledged'
   AND (new_row->>'expires_at')::timestamptz>statement_timestamp()
   AND (new_row->>'expires_at')::timestamptz<=statement_timestamp()+interval '5 minutes';
 END IF;
 IF target.kind='dead_queue_job_expire' AND target_table='queue_jobs' THEN
  permitted := permitted AND old_row->>'status'='processing' AND (old_row->>'locked_until')::timestamptz<statement_timestamp()
   AND (old_row->>'attempt')::integer>=(old_row->>'max_attempts')::integer AND new_row->>'status'='dead'
   AND new_row->>'locked_until' IS NULL AND new_row->>'error_message'='lock_expired_at_max_attempts';
 END IF;
 IF target.kind=ANY(ARRAY['api_approval_expiry','api_agent_card_expiry','api_push_presence_expiry','api_local_inference_expiry','reconcile_protected_grants','reconcile_pa_grants']::text[]) THEN
  IF to_regprocedure('security.api_mechanical_update_permitted(jsonb,text,jsonb,jsonb)') IS NULL THEN RETURN false; END IF;
  permitted := permitted AND COALESCE(security.api_mechanical_update_permitted(
   to_jsonb(target),target_table,old_row,new_row),false);
 END IF;
 RETURN permitted;
END $change$;
CREATE FUNCTION security.prepare_mechanical_write_values(
 target_table text,old_row jsonb,new_row jsonb,operation text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $values$
DECLARE target security.sweep_target_refs := security.mechanical_scope_target();
BEGIN
 IF target.id IS NULL THEN RETURN NULL; END IF;
 IF target.kind=ANY(ARRAY['api_approval_expiry','api_agent_card_expiry','api_push_presence_expiry','api_local_inference_expiry','reconcile_protected_grants','reconcile_pa_grants']::text[]) AND operation='update' THEN RETURN new_row; END IF;
 IF target_table='queue_jobs' AND operation='insert'
  AND to_regprocedure('security.workflow_handoff_row_permitted(jsonb)') IS NOT NULL THEN
  IF security.workflow_handoff_row_permitted(new_row) THEN RETURN new_row; END IF;
 END IF;
 IF target.kind='executor_status_expiry' AND target.source_variant='primary' AND target_table='executors' AND operation='update' AND (true AND new_row->'status' IS NOT DISTINCT FROM '"offline"'::jsonb AND new_row->'status_detail' IS NOT DISTINCT FROM '"Executor heartbeat expired."'::jsonb AND old_row-ARRAY['status','status_detail','updated_at']::text[]=new_row-ARRAY['status','status_detail','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='active_call_expiry' AND target.source_variant='primary' AND target_table='calls' AND operation='update' AND (true AND new_row->'status' IS NOT DISTINCT FROM '"ended"'::jsonb AND (new_row->>'revision')::bigint=(old_row->>'revision')::bigint+1 AND old_row-ARRAY['status','ended_at','revision']::text[]=new_row-ARRAY['status','ended_at','revision']::text[]) THEN RETURN new_row||jsonb_build_object('ended_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='workflow_step_reap' AND target.source_variant='primary' AND target_table='workflow_step_runs' AND operation='update' AND (old_row->>'status' IN ('pending','blocked') AND new_row->'status' IS NOT DISTINCT FROM '"skipped"'::jsonb AND old_row-ARRAY['status','finished_at','updated_at']::text[]=new_row-ARRAY['status','finished_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('finished_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='document_session_reap' AND target.source_variant='primary' AND target_table='run_document_sessions' AND operation='update' AND (true AND new_row->'status' IS NOT DISTINCT FROM '"failed"'::jsonb AND new_row->'error_reason' IS NOT DISTINCT FROM '"executor_lost"'::jsonb AND old_row-ARRAY['status','error_reason','finished_at','updated_at']::text[]=new_row-ARRAY['status','error_reason','finished_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('finished_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' AND target_table='cloud_browser_sessions' AND operation='update' AND (old_row->>'status' IN ('allocating','active','unknown') AND new_row->'status' IS NOT DISTINCT FROM '"releasing"'::jsonb AND new_row->'connect_capability_ciphertext' IS NOT DISTINCT FROM 'null'::jsonb AND new_row->'origin_gate' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['status','connect_capability_ciphertext','origin_gate','updated_at']::text[]=new_row-ARRAY['status','connect_capability_ciphertext','origin_gate','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' AND target_table='cloud_browser_sessions' AND operation='update' AND (old_row->>'status'='releasing' AND new_row->'status' IS NOT DISTINCT FROM '"released"'::jsonb AND new_row->'released_by' IS NOT DISTINCT FROM '"reaper"'::jsonb AND old_row-ARRAY['status','ended_at','released_by','updated_at']::text[]=new_row-ARRAY['status','ended_at','released_by','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('ended_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' AND target_table='cloud_browser_sessions' AND operation='update' AND (old_row->>'status'='releasing' AND new_row->'status' IS NOT DISTINCT FROM '"unknown"'::jsonb AND new_row->'released_by' IS NOT DISTINCT FROM '"reaper"'::jsonb AND new_row->'last_error' IS NOT DISTINCT FROM '"BROWSER_RELEASE_FAILED"'::jsonb AND old_row-ARRAY['status','ended_at','released_by','last_error','updated_at']::text[]=new_row-ARRAY['status','ended_at','released_by','last_error','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('ended_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_session' AND target_table='browser_personal_access_grants' AND operation='update' AND (old_row->>'status' IN ('pending','active') AND new_row->'status' IS NOT DISTINCT FROM '"expired"'::jsonb AND old_row-ARRAY['status','revoked_at','updated_at']::text[]=new_row-ARRAY['status','revoked_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('revoked_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='cloud_browser_expiry' AND target.source_variant='browser_personal_grant' AND target_table='browser_personal_access_grants' AND operation='update' AND (old_row->>'status' IN ('pending','active') AND (old_row->>'expires_at')::timestamptz<=statement_timestamp() AND new_row->'status' IS NOT DISTINCT FROM '"expired"'::jsonb AND old_row-ARRAY['status','revoked_at','updated_at']::text[]=new_row-ARRAY['status','revoked_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('revoked_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='deleted_agent_browser_reconcile' AND target.source_variant='primary' AND target_table='agent_browsers' AND operation='update' AND ((old_row->>'status'='tombstoned' OR (old_row->>'status'='deleting' AND (old_row->>'updated_at')::timestamptz<statement_timestamp()-interval '10 minutes')) AND new_row->'status' IS NOT DISTINCT FROM '"deleting"'::jsonb AND old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='deleted_agent_browser_reconcile' AND target.source_variant='primary' AND target_table='agent_browsers' AND operation='update' AND (old_row->>'status'='deleting' AND new_row->'status' IS NOT DISTINCT FROM '"tombstoned"'::jsonb AND new_row->'last_error' IS NOT DISTINCT FROM '"BROWSER_CONTEXT_DELETE_FAILED"'::jsonb AND old_row-ARRAY['status','last_error','updated_at']::text[]=new_row-ARRAY['status','last_error','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='mailbox_lease_reclaim' AND target.source_variant='primary' AND target_table='agent_mailbox_messages' AND operation='update' AND (old_row->>'status'='processing' AND old_row->>'delivered_at' IS NULL AND (old_row->>'claimed_at')::timestamptz<statement_timestamp()-interval '60 seconds' AND new_row->>'status'=CASE WHEN (old_row->>'attempts')::integer>=3 THEN 'dead_letter' ELSE 'queued' END AND new_row->'claimed_at' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['status','claimed_at','visible_at','updated_at']::text[]=new_row-ARRAY['status','claimed_at','visible_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('visible_at',CASE WHEN (old_row->>'attempts')::integer>=3 THEN old_row->'visible_at' ELSE to_jsonb(statement_timestamp()+make_interval(secs=>CASE (old_row->>'attempts')::integer WHEN 1 THEN 10 WHEN 2 THEN 30 ELSE 60 END)) END,'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_messages' AND operation='update' AND (true AND new_row->'reply_claim_id' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['replied_at','reply_claim_id']::text[]=new_row-ARRAY['replied_at','reply_claim_id']::text[]) THEN RETURN new_row||jsonb_build_object('replied_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_messages' AND operation='update' AND (true AND new_row->'reply_claim_id' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['reply_claim_id']::text[]=new_row-ARRAY['reply_claim_id']::text[]) THEN RETURN new_row; END IF;
 IF target.kind='stale_comms_reply' AND target.source_variant='primary' AND target_table='comms_streams' AND operation='update' AND (true AND new_row->'send_claim_id' IS NOT DISTINCT FROM 'null'::jsonb AND new_row->'send_claimed_at' IS NOT DISTINCT FROM 'null'::jsonb AND new_row->'send_claim_fence_revision' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['send_claim_id','send_claimed_at','send_claim_fence_revision','updated_at']::text[]=new_row-ARRAY['send_claim_id','send_claimed_at','send_claim_fence_revision','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='execution_lease_expire' AND target.source_variant='primary' AND target_table='execution_leases' AND operation='update' AND (old_row->>'status' IN ('issued','acknowledged') AND (old_row->>'expires_at')::timestamptz<statement_timestamp() AND new_row->'status' IS NOT DISTINCT FROM '"expired"'::jsonb AND old_row-ARRAY['status','completed_at','updated_at']::text[]=new_row-ARRAY['status','completed_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('completed_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='execution_lease_expire' AND target.source_variant='primary' AND target_table='execution_environment_instances' AND operation='update' AND (old_row->>'status' IN ('pending','provisioning') AND target.metadata->>'status'='expired' AND EXISTS(SELECT 1 FROM security.sweep_claim_receipts c WHERE c.target_id=target.id AND c.settled_at IS NULL AND c.effect_backend_pid=pg_backend_pid() AND c.effect_full_xid=pg_current_xact_id()::text) AND new_row->'status' IS NOT DISTINCT FROM '"failed"'::jsonb AND new_row->'error_message' IS NOT DISTINCT FROM '"EXECUTION_LEASE_EXPIRED"'::jsonb AND old_row-ARRAY['status','error_message','last_heartbeat_at','updated_at']::text[]=new_row-ARRAY['status','error_message','last_heartbeat_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('last_heartbeat_at',to_jsonb(statement_timestamp()),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='executor_conversation_lease' AND target.source_variant='primary' AND target_table='executor_conversation_leases' AND operation='update' AND (old_row->>'ended_at' IS NULL AND LEAST((old_row->>'idle_expires_at')::timestamptz,(old_row->>'absolute_expires_at')::timestamptz)<=statement_timestamp() AND new_row->'ended_by_user_id' IS NOT DISTINCT FROM 'null'::jsonb AND new_row->'ended_reason' IS NOT DISTINCT FROM '"expired"'::jsonb AND old_row-ARRAY['ended_at','ended_by_user_id','ended_reason']::text[]=new_row-ARRAY['ended_at','ended_by_user_id','ended_reason']::text[]) THEN RETURN new_row||jsonb_build_object('ended_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='agent_email_retention' AND target.source_variant='primary' AND target_table='email_messages' AND operation='update' AND (old_row->>'direction'='inbound' AND new_row->'s3_object_key' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['s3_object_key']::text[]=new_row-ARRAY['s3_object_key']::text[]) THEN RETURN new_row; END IF;
 IF target.kind='agent_email_retention' AND target.source_variant='primary' AND target_table='email_messages' AND operation='update' AND (old_row->>'direction'='outbound' AND old_row->>'delivery_state'='sending' AND (old_row->>'occurred_at')::timestamptz<statement_timestamp()-interval '10 minutes' AND new_row->'delivery_state' IS NOT DISTINCT FROM '"delivery_unknown"'::jsonb AND old_row-ARRAY['delivery_state']::text[]=new_row-ARRAY['delivery_state']::text[]) THEN RETURN new_row; END IF;
 IF target.kind='execution_lease_renew' AND target.source_variant='primary' AND target_table='execution_leases' AND operation='update' AND (true AND old_row-ARRAY['expires_at','updated_at']::text[]=new_row-ARRAY['expires_at','updated_at']::text[]) THEN RETURN new_row||jsonb_build_object('expires_at',to_jsonb(statement_timestamp()+interval '5 minutes'),'updated_at',to_jsonb(statement_timestamp())); END IF;
 IF target.kind='dead_queue_job_expire' AND target.source_variant='primary' AND target_table='queue_jobs' AND operation='update' AND (true AND new_row->'status' IS NOT DISTINCT FROM '"dead"'::jsonb AND new_row->'error_message' IS NOT DISTINCT FROM '"lock_expired_at_max_attempts"'::jsonb AND new_row->'locked_until' IS NOT DISTINCT FROM 'null'::jsonb AND old_row-ARRAY['status','error_message','locked_until']::text[]=new_row-ARRAY['status','error_message','locked_until']::text[]) THEN RETURN new_row; END IF;
 -- INSERT projections and all uncompiled value derivations stay refused.
 RETURN NULL;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $values$;
CREATE FUNCTION security.guard_mechanical_write() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE scope jsonb := security.verified_scope(); target security.sweep_target_refs; prepared jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE'
  AND pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
  IF NOT security.dispatch_queue_transition_permitted(to_jsonb(OLD),to_jsonb(NEW)) THEN
   RAISE EXCEPTION 'Fixed dispatch transition refused' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF scope IS NULL THEN RAISE EXCEPTION 'Original scope required' USING ERRCODE='42501'; END IF;
 IF scope->>'scopeMode' IS DISTINCT FROM 'mechanical' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT r.* INTO target FROM security.sweep_target_refs r WHERE r.id=(scope->>'sweepTargetId')::uuid FOR UPDATE;
 IF target.id IS NULL THEN RAISE EXCEPTION 'Original target required' USING ERRCODE='42501'; END IF;
 IF TG_OP<>'DELETE' THEN
  prepared := security.prepare_mechanical_write_values(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW),lower(TG_OP));
  IF prepared IS NULL THEN RAISE EXCEPTION 'Mechanical values refused' USING ERRCODE='42501'; END IF;
  NEW := jsonb_populate_record(NEW,prepared);
 END IF;
 IF TG_OP='UPDATE' AND NOT security.mechanical_update_permitted(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Mechanical write columns refused' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $write$;
CREATE FUNCTION security.record_mechanical_sweep_effect() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $effect$
DECLARE fields jsonb := security.verified_team_frame(); receipt security.sweep_claim_receipts;
 target security.sweep_target_refs; candidate jsonb; expected jsonb; old_row jsonb := to_jsonb(OLD);
 new_row jsonb; part record; parent_part record; terminal boolean := false;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') OR fields IS NULL OR fields->>12<>'sweep_claim' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.id=(fields->>13)::uuid AND c.fence=fields->>14 AND c.organization_id=(fields->>7)::uuid
   AND c.team_id=(fields->>8)::uuid AND c.principal_kind='service' AND c.principal_id=fields->>10
   AND c.subject_version::text=fields->>11 AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()
   AND c.admission_expires_at>statement_timestamp() AND c.admission_digest=c.nonce_digest
   AND (fields->>18)::bigint<=floor(extract(epoch FROM c.admission_expires_at)*1000)::bigint
   AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp()
   AND security.source_authority_active(c.source_authority_ref,c.source_authority_fence,c.organization_id,c.team_id,
    c.principal_kind,c.principal_id,c.subject_version::text) FOR UPDATE OF c;
 IF receipt.id IS NULL THEN
  IF fields->>9='service' THEN RAISE EXCEPTION 'Original mechanical receipt expired' USING ERRCODE='42501'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT * INTO target FROM security.sweep_target_refs r WHERE r.id=receipt.target_id
  AND r.revision=receipt.target_revision;
 IF target.id IS NULL THEN RAISE EXCEPTION 'Original target changed' USING ERRCODE='42501'; END IF;
 expected := target.metadata;
 IF TG_OP='UPDATE' THEN new_row := to_jsonb(NEW); END IF;
 IF TG_TABLE_NAME=target.target_table THEN
  IF TG_OP='DELETE' THEN terminal := true;
  ELSE
   FOR part IN SELECT * FROM jsonb_each(target.metadata) LOOP
    IF jsonb_typeof(part.value)<>'object' AND new_row ? part.key THEN
     expected := jsonb_set(expected,ARRAY[part.key],new_row->part.key);
    END IF;
   END LOOP;
  END IF;
 ELSE
  FOR parent_part IN SELECT * FROM jsonb_each(target.metadata) LOOP
   IF parent_part.key=TG_TABLE_NAME AND parent_part.value->>'id'=old_row->>'id' THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Parent deletion is not a mechanical root effect' USING ERRCODE='42501'; END IF;
    FOR part IN SELECT * FROM jsonb_each(parent_part.value) LOOP
     IF new_row ? part.key THEN expected := jsonb_set(expected,ARRAY[parent_part.key,part.key],new_row->part.key); END IF;
    END LOOP;
   END IF;
  END LOOP;
 END IF;
 candidate := security.dispatch_candidate_current(target.kind,target.source_variant,target.target_key);
 IF NOT terminal AND (candidate IS NULL OR candidate->'metadata' IS DISTINCT FROM expected
  OR candidate->>'organizationId'<>receipt.organization_id::text OR candidate->>'teamId'<>receipt.team_id::text) THEN
  RAISE EXCEPTION 'Concurrent target change refused' USING ERRCODE='42501'; END IF;
 IF terminal THEN
  UPDATE security.sweep_claim_receipts SET effect_terminal=true,effect_backend_pid=pg_backend_pid(),
   effect_full_xid=pg_current_xact_id()::text WHERE id=receipt.id;
 ELSE
  UPDATE security.sweep_target_refs SET revision=candidate->>'revision',metadata=expected WHERE id=target.id;
  UPDATE security.sweep_claim_receipts SET target_revision=candidate->>'revision',effect_backend_pid=pg_backend_pid(),
   effect_full_xid=pg_current_xact_id()::text WHERE id=receipt.id;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $effect$;
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."agent_browser_logins" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."agent_browser_logins" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."agent_browser_tabs" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."agent_browser_tabs" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."agent_browsers" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."agent_browsers" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."agent_cards" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."agent_cards" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."agent_mailbox_messages" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."agent_mailbox_messages" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."agents" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."agents" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."approval_requests" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."approval_requests" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."browser_personal_access_grants" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."browser_personal_access_grants" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."budget_reservations" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."budget_reservations" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."call_invites" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."call_invites" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."calls" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."calls" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."channels" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."channels" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."cloud_browser_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."cloud_browser_connections" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."cloud_browser_sessions" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."cloud_browser_sessions" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."comms_conversations" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."comms_conversations" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."comms_endpoints" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."comms_endpoints" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."comms_messages" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."comms_messages" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."comms_streams" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."comms_streams" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."email_messages" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."email_messages" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."execution_environment_instances" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."execution_environment_instances" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."execution_environment_templates" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."execution_environment_templates" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."execution_leases" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."execution_leases" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."executor_bindings" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."executor_bindings" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."executor_coding_session_close_requests" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."executor_coding_session_close_requests" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."executor_conversation_leases" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."executor_conversation_leases" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."executors" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."executors" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."knowledge_pages" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."knowledge_pages" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."local_inference_attempts" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."local_inference_attempts" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."local_inference_frames" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."local_inference_frames" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."mailbox_send_actions" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."mailbox_send_actions" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."message_embeddings" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."message_embeddings" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."messages" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."messages" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."projects" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."projects" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."push_send_claims" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."push_send_claims" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."queue_jobs" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."queue_jobs" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."run_basis_scopes" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."run_basis_scopes" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."run_document_sessions" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."run_document_sessions" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."runs" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."runs" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."spreadsheet_heads" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."spreadsheet_heads" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."spreadsheet_op_batches" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."spreadsheet_op_batches" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."task_embeddings" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."task_embeddings" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."tasks" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."tasks" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."threads" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."threads" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."tool_grants" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."tool_grants" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."tool_registry_entries" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."tool_registry_entries" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."user_push_surface_presence" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."user_push_surface_presence" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."workflow_installations" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."workflow_installations" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."workflow_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."workflow_runs" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."workflow_step_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."workflow_step_runs" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."workflow_templates" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public."workflow_templates" FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();
GRANT SELECT("isolation_state","organization_id","run_id","session_id","team_id") ON public."browser_personal_access_grants" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."browser_personal_access_grants" FOR SELECT TO nessie_dispatch_broker_owner USING("browser_personal_access_grants".isolation_state='active' AND "browser_personal_access_grants".organization_id IS NOT NULL AND "browser_personal_access_grants".team_id IS NOT NULL);
GRANT SELECT("connection_id","id","isolation_state","organization_id","team_id") ON public."cloud_browser_sessions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."cloud_browser_sessions" FOR SELECT TO nessie_dispatch_broker_owner USING("cloud_browser_sessions".isolation_state='active' AND "cloud_browser_sessions".organization_id IS NOT NULL AND "cloud_browser_sessions".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","mailbox_connection_id","organization_id","team_id") ON public."comms_endpoints" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."comms_endpoints" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_endpoints".isolation_state='active' AND "comms_endpoints".organization_id IS NOT NULL AND "comms_endpoints".team_id IS NOT NULL);
GRANT SELECT("endpoint_id","id","isolation_state","organization_id","team_id") ON public."comms_streams" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."comms_streams" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_streams".isolation_state='active' AND "comms_streams".organization_id IS NOT NULL AND "comms_streams".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","team_id","template_id") ON public."execution_environment_instances" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."execution_environment_instances" FOR SELECT TO nessie_dispatch_broker_owner USING("execution_environment_instances".isolation_state='active' AND "execution_environment_instances".organization_id IS NOT NULL AND "execution_environment_instances".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","reply_root_message_id","team_id","thread_id") ON public."runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."runs" FOR SELECT TO nessie_dispatch_broker_owner USING("runs".isolation_state='active' AND "runs".organization_id IS NOT NULL AND "runs".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."tasks" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."tasks" FOR SELECT TO nessie_dispatch_broker_owner USING("tasks".isolation_state='active' AND "tasks".organization_id IS NOT NULL AND "tasks".team_id IS NOT NULL);
GRANT SELECT("channel_id","id","isolation_state","organization_id","team_id") ON public."threads" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."threads" FOR SELECT TO nessie_dispatch_broker_owner USING("threads".isolation_state='active' AND "threads".organization_id IS NOT NULL AND "threads".team_id IS NOT NULL);
GRANT SELECT("agent_id","isolation_state","organization_id","team_id","tool_id") ON public."tool_grants" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."tool_grants" FOR SELECT TO nessie_dispatch_broker_owner USING("tool_grants".isolation_state='active' AND "tool_grants".organization_id IS NOT NULL AND "tool_grants".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","team_id","workflow_template_id") ON public."workflow_installations" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."workflow_installations" FOR SELECT TO nessie_dispatch_broker_owner USING("workflow_installations".isolation_state='active' AND "workflow_installations".organization_id IS NOT NULL AND "workflow_installations".team_id IS NOT NULL);
GRANT SELECT("id","installation_id","isolation_state","organization_id","team_id") ON public."workflow_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_graph_path_metadata ON public."workflow_runs" FOR SELECT TO nessie_dispatch_broker_owner USING("workflow_runs".isolation_state='active' AND "workflow_runs".organization_id IS NOT NULL AND "workflow_runs".team_id IS NOT NULL);
DO $closure$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN ('mechanical_scope_target','mechanical_update_permitted','prepare_mechanical_write_values','guard_mechanical_write','record_mechanical_sweep_effect','sweep_row_permitted') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.signature);
  IF f.proname='sweep_row_permitted' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',f.signature);
  END IF;
 END LOOP;
END $closure$;
REVOKE ALL ON FUNCTION security.scope_row_permitted(text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.scope_row_permitted(text,jsonb,text) TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('mechanical_scope_target','mechanical_update_permitted','prepare_mechanical_write_values','guard_mechanical_write','record_mechanical_sweep_effect');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('sweep_row_permitted','scope_row_permitted') AND r.schema_name=n.nspname AND r.object_name=p.proname
 AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['agent_browser_logins','agent_browser_tabs','agent_browsers','agent_cards','agent_mailbox_messages','agents','approval_requests','browser_personal_access_grants','budget_reservations','call_invites','calls','channels','cloud_browser_connections','cloud_browser_sessions','comms_conversations','comms_endpoints','comms_messages','comms_streams','email_messages','execution_environment_instances','execution_environment_templates','execution_leases','executor_bindings','executor_coding_session_close_requests','executor_conversation_leases','executors','knowledge_pages','local_inference_attempts','local_inference_frames','mailbox_send_actions','message_embeddings','messages','projects','push_send_claims','queue_jobs','run_basis_scopes','run_document_sessions','runs','spreadsheet_heads','spreadsheet_op_batches','task_embeddings','tasks','threads','tool_grants','tool_registry_entries','user_push_surface_presence','workflow_installations','workflow_runs','workflow_step_runs','workflow_templates']);
