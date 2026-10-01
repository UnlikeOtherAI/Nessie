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
CREATE FUNCTION security.notification_parent_lineage_nodes(root_kind text,root_id uuid,original_scope jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $nodes$
 WITH RECURSIVE original AS (SELECT original_scope s),lineage(kind,node_id) AS (SELECT root_kind,root_id UNION
 SELECT p.kind,p.node_id FROM lineage n CROSS JOIN original CROSS JOIN LATERAL (
SELECT p.kind,p.node_id FROM public."agents" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."parent_agent_id"::uuid),('AgentLocalInferenceBinding'::text,t."local_inference_binding_id"::uuid),('Attachment'::text,t."avatar_attachment_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Agent' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_access_credentials" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentAccessCredential' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_cards" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('ExecutorContinuation'::text,t."executor_access_change_id"::uuid),('ExecutorContinuation'::text,t."executor_workspace_promotion_id"::uuid),('Message'::text,t."message_id"::uuid),('Message'::text,t."response_message_id"::uuid),('Run'::text,t."resumed_by_run_id"::uuid),('Run'::text,t."run_id"::uuid),('Run'::text,t."wait_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentCard' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_delegations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."coordinator_agent_id"::uuid),('Agent'::text,t."target_agent_id"::uuid),('AgentSpecialist'::text,t."relationship_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."continuation_run_id"::uuid),('Run'::text,t."parent_run_id"::uuid),('Run'::text,t."root_run_id"::uuid),('Run'::text,t."target_run_id"::uuid),('Thread'::text,t."return_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentDelegation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_local_inference_bindings" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('LocalInferenceHost'::text,t."host_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentLocalInferenceBinding' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_mailboxes" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentMailbox' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_specialists" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."coordinator_agent_id"::uuid),('Agent'::text,t."specialist_agent_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentSpecialist' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_ticket_work" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('Executor'::text,t."executor_id"::uuid),('ExecutorStandingPolicy'::text,t."policy_id"::uuid),('Project'::text,t."project_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskEvent'::text,t."started_by_event_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTicketWork' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_triggers" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Board'::text,t."scope_board_id"::uuid),('Channel'::text,t."target_channel_id"::uuid),('CommsEndpoint'::text,CASE WHEN t."scope_kind"::text='comms_endpoint' THEN t."scope_ref"::uuid ELSE NULL::uuid END),('Project'::text,t."scope_project_id"::uuid),('Thread'::text,t."target_thread_id"::uuid),('WorkflowInstallation'::text,t."workflow_installation_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTrigger' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."agent_trigger_deliveries" t CROSS JOIN LATERAL (VALUES ('AgentTrigger'::text,t."trigger_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTriggerDelivery' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."approval_requests" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentAccessCredential'::text,t."agent_access_credential_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='ApprovalRequest' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."attachments" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."removed_by_agent_id"::uuid),('EmailMessage'::text,t."email_message_id"::uuid),('ExecutorCommand'::text,t."executor_command_id"::uuid),('KnowledgePage'::text,t."knowledge_page_id"::uuid),('Message'::text,t."message_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskComment'::text,t."task_comment_id"::uuid)) p(kind,node_id) WHERE n.kind='Attachment' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."boards" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Board' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."board_sources" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='BoardSource' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."channels" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Channel' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."comms_endpoints" t CROSS JOIN LATERAL (VALUES ('Channel'::text,t."room_channel_id"::uuid),('MailboxConnection'::text,t."mailbox_connection_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsEndpoint' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."email_conversations" t CROSS JOIN LATERAL (VALUES ('AgentMailbox'::text,t."mailbox_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='EmailConversation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."email_messages" t CROSS JOIN LATERAL (VALUES ('AgentMailbox'::text,t."mailbox_id"::uuid),('ApprovalRequest'::text,t."approval_id"::uuid),('EmailConversation'::text,t."conversation_id"::uuid),('Run'::text,t."sent_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='EmailMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executors" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Executor' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_bindings" t CROSS JOIN LATERAL (VALUES ('AgentTicketWork'::text,t."ticket_work_id"::uuid),('Executor'::text,t."executor_id"::uuid),('ExecutorCapabilityRevision'::text,t."capability_revision_id"::uuid),('ExecutorConversationLease'::text,t."lease_id"::uuid),('ExecutorSession'::text,t."session_id"::uuid),('ExecutorStandingPolicy'::text,t."standing_policy_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorBinding' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_capability_revisions" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorCapabilityRevision' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_commands" t CROSS JOIN LATERAL (VALUES ('ExecutorBinding'::text,t."binding_id"::uuid),('ToolCall'::text,t."tool_call_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorCommand' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_continuations" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid),('ExecutorBinding'::text,t."binding_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorContinuation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_conversation_leases" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Executor'::text,t."executor_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Run'::text,t."launch_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorConversationLease' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_sessions" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."executor_standing_policies" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorStandingPolicy' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."inference_resource_admissions" t CROSS JOIN LATERAL (VALUES ('LocalInferenceAttempt'::text,t."attempt_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='InferenceResourceAdmission' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."iterations" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Iteration' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."knowledge_pages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('KnowledgePage'::text,t."parent_page_id"::uuid),('KnowledgePageVersion'::text,t."published_version_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid),('Project'::text,t."project_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."knowledge_page_versions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."author_type"::text='agent' THEN t."author_id"::uuid ELSE NULL::uuid END),('Attachment'::text,t."attachment_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePageVersion' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."knowledge_spaces" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."owner_agent_id"::uuid),('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgeSpace' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."local_inference_attempts" t CROSS JOIN LATERAL (VALUES ('AgentLocalInferenceBinding'::text,t."binding_id"::uuid),('InferenceResourceAdmission'::text,t."resource_admission_id"::uuid),('LocalInferenceHost'::text,t."host_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='LocalInferenceAttempt' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."local_inference_hosts" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid)) p(kind,node_id) WHERE n.kind='LocalInferenceHost' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Message' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."outcome_jobs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."lead_agent_id"::uuid),('Agent'::text,t."saved_lead_agent_id"::uuid),('OutcomeJobSetupRevision'::text,t."approved_setup_revision_id"::uuid),('OutcomeJobSetupRevision'::text,t."current_setup_revision_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."root_run_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='OutcomeJob' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."outcome_job_setup_revisions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."proposed_by_agent_id"::uuid),('AgentCard'::text,t."approval_card_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."proposed_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='OutcomeJobSetupRevision' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."projects" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."avatar_attachment_id"::uuid)) p(kind,node_id) WHERE n.kind='Project' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentDelegation'::text,t."delegation_invocation_id"::uuid),('AgentLocalInferenceBinding'::text,t."local_inference_binding_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('AgentTriggerDelivery'::text,t."trigger_delivery_id"::uuid),('InferenceResourceAdmission'::text,t."inference_resource_admission_id"::uuid),('LocalInferenceHost'::text,t."local_inference_host_id"::uuid),('Message'::text,t."reply_root_message_id"::uuid),('Message'::text,t."trigger_message_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."continuation_of_run_id"::uuid),('Run'::text,t."delegation_root_run_id"::uuid),('Run'::text,t."restart_of_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Run' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."tasks" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Agent'::text,t."assignee_agent_id"::uuid),('Board'::text,t."board_id"::uuid),('Iteration'::text,t."iteration_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."parent_task_id"::uuid),('TaskType'::text,t."type_id"::uuid)) p(kind,node_id) WHERE n.kind='Task' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."task_comments" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."author_agent_id"::uuid),('BoardSource'::text,t."source_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskComment' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."task_events" t CROSS JOIN LATERAL (VALUES ('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskEvent' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."task_types" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskType' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."threads" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='Thread' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."tool_calls" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('ExecutorBinding'::text,t."executor_binding_id"::uuid),('Run'::text,t."run_id"::uuid),('ToolCall'::text,t."parent_tool_call_id"::uuid)) p(kind,node_id) WHERE n.kind='ToolCall' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."workflow_installations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('WorkflowTemplate'::text,t."workflow_template_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowInstallation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL SELECT p.kind,p.node_id FROM public."workflow_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='WorkflowTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL) p WHERE p.node_id IS NOT NULL)
 SELECT CASE WHEN count(*)<=10000 THEN jsonb_agg(jsonb_build_object('kind',kind,'id',node_id) ORDER BY kind,node_id)
 ELSE NULL END FROM lineage
$nodes$;
ALTER FUNCTION security.notification_parent_lineage_nodes(text,uuid,jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.notification_parent_lineage_nodes(text,uuid,jsonb) FROM PUBLIC;
CREATE FUNCTION security.lock_notification_parent_lineage(root_kind text,root_id uuid,original_scope jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $locks$
DECLARE nodes jsonb;node jsonb;table_name text;locked uuid;s jsonb:=security.require_team_scope();
BEGIN
 IF root_kind NOT IN ('Message','Task','ApprovalRequest','KnowledgePage','KnowledgePageVersion','Agent')
  OR original_scope->>'principalKind' IS DISTINCT FROM 'user'
  OR original_scope->>'organizationId' IS DISTINCT FROM s->>'organizationId'
  OR original_scope->>'teamId' IS DISTINCT FROM s->>'teamId' THEN RETURN false;END IF;
 nodes:=security.notification_parent_lineage_nodes(root_kind,root_id,original_scope);
 IF nodes IS NULL THEN RETURN false;END IF;
 FOR node IN SELECT n FROM jsonb_array_elements(nodes) n LOOP
  table_name:=CASE node->>'kind'
 WHEN 'Agent' THEN 'agents'
 WHEN 'AgentAccessCredential' THEN 'agent_access_credentials'
 WHEN 'AgentCard' THEN 'agent_cards'
 WHEN 'AgentDelegation' THEN 'agent_delegations'
 WHEN 'AgentLocalInferenceBinding' THEN 'agent_local_inference_bindings'
 WHEN 'AgentMailbox' THEN 'agent_mailboxes'
 WHEN 'AgentSpecialist' THEN 'agent_specialists'
 WHEN 'AgentTicketWork' THEN 'agent_ticket_work'
 WHEN 'AgentTrigger' THEN 'agent_triggers'
 WHEN 'AgentTriggerDelivery' THEN 'agent_trigger_deliveries'
 WHEN 'ApprovalRequest' THEN 'approval_requests'
 WHEN 'Attachment' THEN 'attachments'
 WHEN 'Board' THEN 'boards'
 WHEN 'BoardSource' THEN 'board_sources'
 WHEN 'Channel' THEN 'channels'
 WHEN 'CommsEndpoint' THEN 'comms_endpoints'
 WHEN 'EmailConversation' THEN 'email_conversations'
 WHEN 'EmailMessage' THEN 'email_messages'
 WHEN 'Executor' THEN 'executors'
 WHEN 'ExecutorBinding' THEN 'executor_bindings'
 WHEN 'ExecutorCapabilityRevision' THEN 'executor_capability_revisions'
 WHEN 'ExecutorCommand' THEN 'executor_commands'
 WHEN 'ExecutorContinuation' THEN 'executor_continuations'
 WHEN 'ExecutorConversationLease' THEN 'executor_conversation_leases'
 WHEN 'ExecutorSession' THEN 'executor_sessions'
 WHEN 'ExecutorStandingPolicy' THEN 'executor_standing_policies'
 WHEN 'InferenceResourceAdmission' THEN 'inference_resource_admissions'
 WHEN 'Iteration' THEN 'iterations'
 WHEN 'KnowledgePage' THEN 'knowledge_pages'
 WHEN 'KnowledgePageVersion' THEN 'knowledge_page_versions'
 WHEN 'KnowledgeSpace' THEN 'knowledge_spaces'
 WHEN 'LocalInferenceAttempt' THEN 'local_inference_attempts'
 WHEN 'LocalInferenceHost' THEN 'local_inference_hosts'
 WHEN 'MailboxConnection' THEN 'mailbox_connections'
 WHEN 'Message' THEN 'messages'
 WHEN 'OutcomeJob' THEN 'outcome_jobs'
 WHEN 'OutcomeJobSetupRevision' THEN 'outcome_job_setup_revisions'
 WHEN 'Project' THEN 'projects'
 WHEN 'Run' THEN 'runs'
 WHEN 'Task' THEN 'tasks'
 WHEN 'TaskComment' THEN 'task_comments'
 WHEN 'TaskEvent' THEN 'task_events'
 WHEN 'TaskType' THEN 'task_types'
 WHEN 'Thread' THEN 'threads'
 WHEN 'ToolCall' THEN 'tool_calls'
 WHEN 'WorkflowInstallation' THEN 'workflow_installations'
 WHEN 'WorkflowTemplate' THEN 'workflow_templates' ELSE NULL END;
  IF table_name IS NULL THEN RETURN false;END IF;
  -- The table is compiled from the frozen canonical graph; neither SQL nor a
  -- table selector is supplied by a caller, and only its identifier is read.
  EXECUTE format('SELECT id FROM public.%I WHERE id=$1 FOR UPDATE',table_name) INTO locked USING (node->>'id')::uuid;
  IF locked IS NULL THEN RETURN false;END IF;
 END LOOP;
 RETURN nodes=security.notification_parent_lineage_nodes(root_kind,root_id,original_scope)
  AND security.private_pa_original_lineage_visible(root_kind,root_id,original_scope);
END $locks$;
ALTER FUNCTION security.lock_notification_parent_lineage(text,uuid,jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.lock_notification_parent_lineage(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.lock_notification_parent_lineage(text,uuid,jsonb) TO nessie_notification_commit_owner;
GRANT EXECUTE ON FUNCTION security.require_team_scope() TO nessie_reference_guard_owner;
GRANT UPDATE(id) ON public.agent_access_credentials,public.agent_cards,public.agent_delegations,public.agent_local_inference_bindings,public.agent_mailboxes,public.agent_specialists,public.agent_ticket_work,public.agent_trigger_deliveries,public.agent_triggers,public.agents,public.approval_requests,public.attachments,public.board_sources,public.boards,public.channels,public.comms_endpoints,public.email_conversations,public.email_messages,public.executor_bindings,public.executor_capability_revisions,public.executor_commands,public.executor_continuations,public.executor_conversation_leases,public.executor_sessions,public.executor_standing_policies,public.executors,public.inference_resource_admissions,public.iterations,public.knowledge_page_versions,public.knowledge_pages,public.knowledge_spaces,public.local_inference_attempts,public.local_inference_hosts,public.mailbox_connections,public.messages,public.outcome_job_setup_revisions,public.outcome_jobs,public.projects,public.runs,public.task_comments,public.task_events,public.task_types,public.tasks,public.threads,public.tool_calls,public.workflow_installations,public.workflow_templates TO nessie_reference_guard_owner;
CREATE POLICY notification_canonical_lock ON public.agent_access_credentials FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_access_credentials AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_cards FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_cards AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_delegations FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_delegations AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_local_inference_bindings FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_local_inference_bindings AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_mailboxes FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_mailboxes AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_specialists FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_specialists AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_ticket_work FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_ticket_work AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_trigger_deliveries FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_trigger_deliveries AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agent_triggers FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agent_triggers AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.agents FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.agents AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.approval_requests FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.approval_requests AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.attachments FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.attachments AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.board_sources FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.board_sources AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.boards FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.boards AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.channels FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.channels AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.comms_endpoints FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.comms_endpoints AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.email_conversations FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.email_conversations AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.email_messages FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.email_messages AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_bindings FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_bindings AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_capability_revisions FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_capability_revisions AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_commands FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_commands AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_continuations FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_continuations AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_conversation_leases FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_conversation_leases AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_sessions FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_sessions AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executor_standing_policies FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executor_standing_policies AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.executors FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.executors AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.inference_resource_admissions FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.inference_resource_admissions AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.iterations FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.iterations AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.knowledge_page_versions FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.knowledge_page_versions AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.knowledge_pages FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.knowledge_pages AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.knowledge_spaces FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.knowledge_spaces AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.local_inference_attempts FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.local_inference_attempts AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.local_inference_hosts FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.local_inference_hosts AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.mailbox_connections FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.mailbox_connections AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.messages FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.messages AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.outcome_job_setup_revisions FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.outcome_job_setup_revisions AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.outcome_jobs FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.outcome_jobs AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.projects FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.projects AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.runs FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.runs AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.task_comments FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.task_comments AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.task_events FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.task_events AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.task_types FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.task_types AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.tasks FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.tasks AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.threads FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.threads AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.tool_calls FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.tool_calls AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.workflow_installations FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.workflow_installations AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE POLICY notification_canonical_lock ON public.workflow_templates FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false); CREATE POLICY notification_canonical_no_write ON public.workflow_templates AS RESTRICTIVE FOR UPDATE TO nessie_reference_guard_owner USING(true) WITH CHECK(false);
CREATE OR REPLACE FUNCTION security.mcp_original_execution_projection_for_purpose(original_claim_id uuid,original_claim_fence text,retain_notification_origin boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
DECLARE installed jsonb:=security.require_team_scope(); s jsonb; p jsonb; actor uuid; parents record;
 original_claim security.job_claim_receipts; original_receipt jsonb;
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
  original_receipt:=security.notification_original_producer();
  IF original_receipt IS NULL OR original_receipt->'requestControl'->>'kind' IS DISTINCT FROM 'job_receipt'
   OR original_receipt->'requestControl'->>'authorityRef' IS DISTINCT FROM original_claim_id::text
   OR original_receipt->'requestControl'->>'authorityFence' IS DISTINCT FROM original_claim_fence
   OR original_receipt->'requestControl'->>'principalId' IS DISTINCT FROM original_claim.principal_id
   OR original_receipt->'requestControl'->>'subjectVersion' IS DISTINCT FROM original_claim.subject_version::text
   OR original_receipt->>'organizationId' IS DISTINCT FROM original_claim.organization_id::text
   OR original_receipt->>'teamId' IS DISTINCT FROM original_claim.team_id::text THEN
   RAISE EXCEPTION 'Original notification claim changed' USING ERRCODE='42501'; END IF;
  s:=(original_receipt->'requestControl')||jsonb_build_object('authorityKind','job_claim','principalKind','user',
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

ALTER POLICY notification_original_queue ON public.queue_jobs USING(security.original_notification_execution_permit() AND EXISTS(SELECT 1 FROM security.job_claim_receipts c
 WHERE c.id=(security.notification_original_producer()->'requestControl'->>'authorityRef')::uuid
  AND c.fence=security.notification_original_producer()->'requestControl'->>'authorityFence'
  AND c.queue_job_id=queue_jobs.id AND c.organization_id=queue_jobs.organization_id AND c.team_id=queue_jobs.team_id
  AND queue_jobs.claim_receipt_id=c.id AND queue_jobs.claim_fence=c.fence));
ALTER POLICY notification_original_queue_lock ON public.queue_jobs USING(security.original_notification_execution_permit() AND EXISTS(SELECT 1 FROM security.job_claim_receipts c
 WHERE c.id=(security.notification_original_producer()->'requestControl'->>'authorityRef')::uuid
  AND c.fence=security.notification_original_producer()->'requestControl'->>'authorityFence'
  AND c.queue_job_id=queue_jobs.id AND c.organization_id=queue_jobs.organization_id AND c.team_id=queue_jobs.team_id
  AND queue_jobs.claim_receipt_id=c.id AND queue_jobs.claim_fence=c.fence));
ALTER POLICY original_notification_queue_metadata ON public.queue_jobs USING(
 security.verified_scope()->>'authorityKind'='job_claim' AND security.verified_scope()->>'principalKind'='user'
 AND organization_id::text=security.verified_scope()->>'organizationId' AND team_id::text=security.verified_scope()->>'teamId'
 AND claim_receipt_id::text=security.verified_scope()->>'authorityRef' AND claim_fence=security.verified_scope()->>'authorityFence'
 AND status='processing' AND locked_until>clock_timestamp() AND topic IN ('attention.dispatch','run.execute','notification.materialize'));
ALTER POLICY original_notification_queue_metadata_lock ON public.queue_jobs USING(
 security.verified_scope()->>'authorityKind'='job_claim' AND security.verified_scope()->>'principalKind'='user'
 AND organization_id::text=security.verified_scope()->>'organizationId' AND team_id::text=security.verified_scope()->>'teamId'
 AND claim_receipt_id::text=security.verified_scope()->>'authorityRef' AND claim_fence=security.verified_scope()->>'authorityFence'
 AND status='processing' AND locked_until>clock_timestamp() AND topic IN ('attention.dispatch','run.execute','notification.materialize'));
GRANT SELECT ON security.local_notification_receipts,security.local_notification_commits TO nessie_mcp_execution_projection_owner;
GRANT EXECUTE ON FUNCTION security.notification_request_active(jsonb),security.lock_notification_author_control(jsonb)
 TO nessie_auth_broker_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('auth_begin_before_local_notification','auth_endpoint_before_notification_intents','auth_registered_endpoint_active','lock_local_notification_execution','lock_notification_parent_lineage','mcp_original_execution_projection_for_purpose','notification_original_producer','notification_parent_lineage_nodes','notification_registration_for_request','original_notification_execution_permit','original_notification_parent_visible','require_team_scope') ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['agent_access_credentials','agent_cards','agent_delegations','agent_local_inference_bindings','agent_mailboxes','agent_specialists','agent_ticket_work','agent_trigger_deliveries','agent_triggers','agents','approval_requests','attachments','board_sources','boards','channels','comms_endpoints','email_conversations','email_messages','executor_bindings','executor_capability_revisions','executor_commands','executor_continuations','executor_conversation_leases','executor_sessions','executor_standing_policies','executors','inference_resource_admissions','iterations','knowledge_page_versions','knowledge_pages','knowledge_spaces','local_inference_attempts','local_inference_hosts','mailbox_connections','messages','outcome_job_setup_revisions','outcome_jobs','projects','queue_jobs','runs','task_comments','task_events','task_types','tasks','threads','tool_calls','workflow_installations','workflow_templates']);
