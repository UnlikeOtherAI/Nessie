-- Core34: private MCP audiences, original OAuth state, and closed metadata publication.
CREATE OR REPLACE FUNCTION security.private_pa_lineage_visible(root_kind text,root_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $privacy$
 WITH RECURSIVE original AS (SELECT security.verified_scope() s),
 lineage(kind,node_id) AS (SELECT root_kind,root_id UNION
 SELECT p.kind,p.node_id FROM lineage n CROSS JOIN original CROSS JOIN LATERAL (
SELECT p.kind,p.node_id FROM public."agents" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."parent_agent_id"::uuid),('AgentLocalInferenceBinding'::text,t."local_inference_binding_id"::uuid),('Attachment'::text,t."avatar_attachment_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Agent' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_access_credentials" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentAccessCredential' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_browsers" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('CloudBrowserConnection'::text,t."connection_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentBrowser' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_cards" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('ExecutorContinuation'::text,t."executor_access_change_id"::uuid),('ExecutorContinuation'::text,t."executor_workspace_promotion_id"::uuid),('Message'::text,t."message_id"::uuid),('Message'::text,t."response_message_id"::uuid),('Run'::text,t."resumed_by_run_id"::uuid),('Run'::text,t."run_id"::uuid),('Run'::text,t."wait_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentCard' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_delegations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."coordinator_agent_id"::uuid),('Agent'::text,t."target_agent_id"::uuid),('AgentSpecialist'::text,t."relationship_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."continuation_run_id"::uuid),('Run'::text,t."parent_run_id"::uuid),('Run'::text,t."root_run_id"::uuid),('Run'::text,t."target_run_id"::uuid),('Thread'::text,t."return_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentDelegation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_local_inference_bindings" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('LocalInferenceHost'::text,t."host_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentLocalInferenceBinding' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_mailboxes" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentMailbox' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_mailbox_messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."actor_type"::text='agent' THEN t."actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."from_agent_id"::uuid),('Agent'::text,t."to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Plan'::text,t."plan_id"::uuid),('PlanStep'::text,t."plan_step_id"::uuid),('TaskSet'::text,t."task_set_id"::uuid),('Thread'::text,t."thread_id"::uuid),('WorkflowRun'::text,t."workflow_run_id"::uuid),('WorkflowStepRun'::text,t."workflow_step_run_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentMailboxMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_specialists" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."coordinator_agent_id"::uuid),('Agent'::text,t."specialist_agent_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentSpecialist' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_ticket_work" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('Executor'::text,t."executor_id"::uuid),('ExecutorStandingPolicy'::text,t."policy_id"::uuid),('Project'::text,t."project_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskEvent'::text,t."started_by_event_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTicketWork' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_todos" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTodoTemplate'::text,t."template_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('Run'::text,t."active_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTodo' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_todo_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Run'::text,t."proposed_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTodoTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_triggers" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Board'::text,t."scope_board_id"::uuid),('Channel'::text,t."target_channel_id"::uuid),('CommsEndpoint'::text,CASE WHEN t."scope_kind"::text='comms_endpoint' THEN t."scope_ref"::uuid ELSE NULL::uuid END),('Project'::text,t."scope_project_id"::uuid),('Thread'::text,t."target_thread_id"::uuid),('WorkflowInstallation'::text,t."workflow_installation_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTrigger' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."agent_trigger_deliveries" t CROSS JOIN LATERAL (VALUES ('AgentTrigger'::text,t."trigger_id"::uuid)) p(kind,node_id) WHERE n.kind='AgentTriggerDelivery' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."approval_requests" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentAccessCredential'::text,t."agent_access_credential_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='ApprovalRequest' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."attachments" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."removed_by_agent_id"::uuid),('EmailMessage'::text,t."email_message_id"::uuid),('ExecutorCommand'::text,t."executor_command_id"::uuid),('KnowledgePage'::text,t."knowledge_page_id"::uuid),('Message'::text,t."message_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskComment'::text,t."task_comment_id"::uuid)) p(kind,node_id) WHERE n.kind='Attachment' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."boards" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Board' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."board_columns" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid)) p(kind,node_id) WHERE n.kind='BoardColumn' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."board_sources" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='BoardSource' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."browser_personal_access_grants" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('CloudBrowserSession'::text,t."session_id"::uuid),('Run'::text,t."run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='BrowserPersonalAccessGrant' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."budget_alerts" t CROSS JOIN LATERAL (VALUES ('Project'::text,CASE WHEN t."scope_type"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='BudgetAlert' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."calls" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."created_via_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='Call' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."channels" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Channel' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."cloud_browser_sessions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentBrowser'::text,t."agent_browser_id"::uuid),('CloudBrowserConnection'::text,t."connection_id"::uuid),('Run'::text,t."run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='CloudBrowserSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_conversations" t CROSS JOIN LATERAL (VALUES ('Thread'::text,t."agent_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsConversation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_endpoints" t CROSS JOIN LATERAL (VALUES ('Channel'::text,t."room_channel_id"::uuid),('MailboxConnection'::text,t."mailbox_connection_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsEndpoint' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."author_agent_id"::uuid),('CommsConversation'::text,t."conversation_id"::uuid),('CommsMessage'::text,t."reply_to_message_id"::uuid),('CommsStream'::text,t."stream_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."comms_streams" t CROSS JOIN LATERAL (VALUES ('CommsEndpoint'::text,t."endpoint_id"::uuid)) p(kind,node_id) WHERE n.kind='CommsStream' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboards" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Dashboard' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_data_sources" t CROSS JOIN LATERAL (VALUES ('DashboardDataset'::text,t."latest_dataset_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardDataSource' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_datasets" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."attachment_id"::uuid),('DashboardDataSource'::text,t."source_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardDataset' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_widgets" t CROSS JOIN LATERAL (VALUES ('Dashboard'::text,t."dashboard_id"::uuid),('DashboardDataSource'::text,t."source_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardWidget' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."dashboard_widget_snapshots" t CROSS JOIN LATERAL (VALUES ('Dashboard'::text,t."dashboard_id"::uuid),('DashboardDataset'::text,t."dataset_id"::uuid),('DashboardWidget'::text,t."widget_id"::uuid)) p(kind,node_id) WHERE n.kind='DashboardWidgetSnapshot' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."email_conversations" t CROSS JOIN LATERAL (VALUES ('AgentMailbox'::text,t."mailbox_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='EmailConversation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."email_messages" t CROSS JOIN LATERAL (VALUES ('AgentMailbox'::text,t."mailbox_id"::uuid),('ApprovalRequest'::text,t."approval_id"::uuid),('EmailConversation'::text,t."conversation_id"::uuid),('Run'::text,t."sent_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='EmailMessage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."execution_environment_instances" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."launched_by_actor_type"::text='agent' THEN t."launched_by_actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('ExecutionEnvironmentTemplate'::text,t."template_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('WorkflowRun'::text,t."workflow_run_id"::uuid),('WorkflowStepRun'::text,t."workflow_step_run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutionEnvironmentInstance' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."execution_environment_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutionEnvironmentTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executors" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Executor' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_bindings" t CROSS JOIN LATERAL (VALUES ('AgentTicketWork'::text,t."ticket_work_id"::uuid),('Executor'::text,t."executor_id"::uuid),('ExecutorCapabilityRevision'::text,t."capability_revision_id"::uuid),('ExecutorConversationLease'::text,t."lease_id"::uuid),('ExecutorSession'::text,t."session_id"::uuid),('ExecutorStandingPolicy'::text,t."standing_policy_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorBinding' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_capability_revisions" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorCapabilityRevision' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_commands" t CROSS JOIN LATERAL (VALUES ('ExecutorBinding'::text,t."binding_id"::uuid),('ToolCall'::text,t."tool_call_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorCommand' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_continuations" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid),('ExecutorBinding'::text,t."binding_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorContinuation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_conversation_leases" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Executor'::text,t."executor_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Run'::text,t."launch_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorConversationLease' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_sessions" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."executor_standing_policies" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid)) p(kind,node_id) WHERE n.kind='ExecutorStandingPolicy' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."inference_resource_admissions" t CROSS JOIN LATERAL (VALUES ('LocalInferenceAttempt'::text,t."attempt_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='InferenceResourceAdmission' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."iterations" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='Iteration' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_pages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('KnowledgePage'::text,t."parent_page_id"::uuid),('KnowledgePageVersion'::text,t."published_version_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid),('Project'::text,t."project_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePage' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_page_annotations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."author_type"::text='agent' THEN t."author_id"::uuid ELSE NULL::uuid END),('Agent'::text,CASE WHEN t."resolved_by_type"::text='agent' THEN t."resolved_by_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."delegated_by_agent_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid),('KnowledgePageAnnotation'::text,t."parent_id"::uuid),('KnowledgePageVersion'::text,t."anchor_version_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePageAnnotation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_page_versions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."author_type"::text='agent' THEN t."author_id"::uuid ELSE NULL::uuid END),('Attachment'::text,t."attachment_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgePageVersion' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."knowledge_spaces" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."owner_agent_id"::uuid),('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='KnowledgeSpace' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."local_inference_attempts" t CROSS JOIN LATERAL (VALUES ('AgentLocalInferenceBinding'::text,t."binding_id"::uuid),('InferenceResourceAdmission'::text,t."resource_admission_id"::uuid),('LocalInferenceHost'::text,t."host_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='LocalInferenceAttempt' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."local_inference_hosts" t CROSS JOIN LATERAL (VALUES ('Executor'::text,t."executor_id"::uuid)) p(kind,node_id) WHERE n.kind='LocalInferenceHost' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."mcp_catalog_entries" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."icon_attachment_id"::uuid)) p(kind,node_id) WHERE n.kind='McpCatalogEntry' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."mcp_server_instances" t CROSS JOIN LATERAL (VALUES ('Channel'::text,CASE WHEN t."scope_type"::text='channel' THEN t."scope_id"::uuid ELSE NULL::uuid END),('McpCatalogEntry'::text,t."catalog_entry_id"::uuid),('Project'::text,CASE WHEN t."scope_type"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='McpServerInstance' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."messages" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Message' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."outcome_jobs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."lead_agent_id"::uuid),('Agent'::text,t."saved_lead_agent_id"::uuid),('OutcomeJobSetupRevision'::text,t."approved_setup_revision_id"::uuid),('OutcomeJobSetupRevision'::text,t."current_setup_revision_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."root_run_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='OutcomeJob' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."outcome_job_setup_revisions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."proposed_by_agent_id"::uuid),('AgentCard'::text,t."approval_card_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."proposed_by_run_id"::uuid)) p(kind,node_id) WHERE n.kind='OutcomeJobSetupRevision' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."personal_agent_core_overlays" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid)) p(kind,node_id) WHERE n.kind='PersonalAgentCoreOverlay' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."plans" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid)) p(kind,node_id) WHERE n.kind='Plan' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."plan_steps" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."assigned_agent_id"::uuid),('Plan'::text,t."plan_id"::uuid)) p(kind,node_id) WHERE n.kind='PlanStep' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."policy_rules" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."scope"::text='agent' THEN t."scope_id"::uuid ELSE NULL::uuid END),('Channel'::text,CASE WHEN t."scope"::text='channel' THEN t."scope_id"::uuid ELSE NULL::uuid END),('Project'::text,CASE WHEN t."scope"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END),('ToolRegistryEntry'::text,CASE WHEN t."scope"::text='tool' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='PolicyRule' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."projects" t CROSS JOIN LATERAL (VALUES ('Attachment'::text,t."avatar_attachment_id"::uuid)) p(kind,node_id) WHERE n.kind='Project' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('AgentDelegation'::text,t."delegation_invocation_id"::uuid),('AgentLocalInferenceBinding'::text,t."local_inference_binding_id"::uuid),('AgentTrigger'::text,t."trigger_id"::uuid),('AgentTriggerDelivery'::text,t."trigger_delivery_id"::uuid),('InferenceResourceAdmission'::text,t."inference_resource_admission_id"::uuid),('LocalInferenceHost'::text,t."local_inference_host_id"::uuid),('Message'::text,t."reply_root_message_id"::uuid),('Message'::text,t."trigger_message_id"::uuid),('OutcomeJob'::text,t."outcome_job_id"::uuid),('Run'::text,t."continuation_of_run_id"::uuid),('Run'::text,t."delegation_root_run_id"::uuid),('Run'::text,t."restart_of_run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Run' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."run_checkpoints" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Message'::text,t."root_message_id"::uuid),('Run'::text,t."consumed_by_run_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='RunCheckpoint' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."run_document_sessions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Attachment'::text,t."attachment_id"::uuid),('KnowledgePage'::text,t."override_parent_page_id"::uuid),('KnowledgePage'::text,t."page_id"::uuid),('KnowledgePage'::text,t."parent_page_id"::uuid),('KnowledgeSpace'::text,t."override_space_id"::uuid),('KnowledgeSpace'::text,t."space_id"::uuid),('Run'::text,t."run_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='RunDocumentSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."secrets" t CROSS JOIN LATERAL (VALUES ('Project'::text,CASE WHEN t."scope_type"::text='project' THEN t."scope_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='Secret' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."tasks" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Agent'::text,t."assignee_agent_id"::uuid),('Board'::text,t."board_id"::uuid),('Iteration'::text,t."iteration_id"::uuid),('Project'::text,t."project_id"::uuid),('Run'::text,t."run_id"::uuid),('Task'::text,t."parent_task_id"::uuid),('TaskType'::text,t."type_id"::uuid)) p(kind,node_id) WHERE n.kind='Task' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_checklists" t CROSS JOIN LATERAL (VALUES ('AgentTodoTemplate'::text,t."source_template_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskChecklist' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_comments" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."author_agent_id"::uuid),('BoardSource'::text,t."source_id"::uuid),('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskComment' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_events" t CROSS JOIN LATERAL (VALUES ('Task'::text,t."task_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskEvent' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_field_definitions" t CROSS JOIN LATERAL (VALUES ('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskFieldDefinition' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_labels" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('BoardSource'::text,t."source_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskLabel' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_sets" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."execution_agent_id"::uuid),('Attachment'::text,t."source_attachment_id"::uuid),('KnowledgePage'::text,t."output_page_id"::uuid),('KnowledgePageVersion'::text,t."source_version_id"::uuid),('Message'::text,t."origin_message_id"::uuid),('TaskSetItem'::text,t."current_item_id"::uuid),('Thread'::text,t."execution_thread_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskSet' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_set_attempts" t CROSS JOIN LATERAL (VALUES ('Run'::text,t."run_id"::uuid),('Task'::text,t."task_id"::uuid),('TaskSetItem'::text,t."item_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskSetAttempt' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_set_items" t CROSS JOIN LATERAL (VALUES ('KnowledgePage'::text,t."output_page_id"::uuid),('TaskSet'::text,t."task_set_id"::uuid),('TaskSetAttempt'::text,t."current_attempt_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskSetItem' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."task_types" t CROSS JOIN LATERAL (VALUES ('Board'::text,t."board_id"::uuid),('Project'::text,t."project_id"::uuid)) p(kind,node_id) WHERE n.kind='TaskType' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."thoughts" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."owner_type"::text='agent' THEN t."owner_id"::uuid ELSE NULL::uuid END),('Agent'::text,t."private_to_agent_id"::uuid),('Channel'::text,CASE WHEN t."audience_type"::text='channel' THEN t."audience_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,CASE WHEN t."audience_type"::text='project' THEN t."audience_id"::uuid ELSE NULL::uuid END),('Project'::text,t."project_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='Thought' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."threads" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid)) p(kind,node_id) WHERE n.kind='Thread' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."tool_calls" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('ExecutorBinding'::text,t."executor_binding_id"::uuid),('Run'::text,t."run_id"::uuid),('ToolCall'::text,t."parent_tool_call_id"::uuid)) p(kind,node_id) WHERE n.kind='ToolCall' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."tool_registry_entries" t CROSS JOIN LATERAL (VALUES ('McpServerInstance'::text,t."mcp_instance_id"::uuid)) p(kind,node_id) WHERE n.kind='ToolRegistryEntry' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."voice_sessions" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."agent_id"::uuid),('Channel'::text,t."channel_id"::uuid),('Message'::text,t."transcript_message_id"::uuid),('Thread'::text,t."thread_id"::uuid)) p(kind,node_id) WHERE n.kind='VoiceSession' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_installations" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END),('Channel'::text,t."channel_id"::uuid),('Project'::text,t."project_id"::uuid),('WorkflowTemplate'::text,t."workflow_template_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowInstallation' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."retried_by_actor_type"::text='agent' THEN t."retried_by_actor_id"::uuid ELSE NULL::uuid END),('Agent'::text,CASE WHEN t."started_by_actor_type"::text='agent' THEN t."started_by_actor_id"::uuid ELSE NULL::uuid END),('AgentTrigger'::text,t."trigger_id"::uuid),('AgentTriggerDelivery'::text,t."trigger_delivery_id"::uuid),('Channel'::text,t."origin_channel_id"::uuid),('Message'::text,t."origin_message_id"::uuid),('Message'::text,t."reply_root_message_id"::uuid),('Plan'::text,t."plan_id"::uuid),('PlanStep'::text,t."plan_step_id"::uuid),('Run'::text,t."parent_run_id"::uuid),('Thread'::text,t."origin_thread_id"::uuid),('WorkflowInstallation'::text,t."installation_id"::uuid),('WorkflowRun'::text,t."retried_from_workflow_run_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowRun' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_step_runs" t CROSS JOIN LATERAL (VALUES ('Agent'::text,t."assigned_agent_id"::uuid),('Run'::text,t."agent_run_id"::uuid),('Task'::text,t."task_id"::uuid),('WorkflowRun'::text,t."workflow_run_id"::uuid)) p(kind,node_id) WHERE n.kind='WorkflowStepRun' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT p.kind,p.node_id FROM public."workflow_templates" t CROSS JOIN LATERAL (VALUES ('Agent'::text,CASE WHEN t."created_by_actor_type"::text='agent' THEN t."created_by_actor_id"::uuid ELSE NULL::uuid END)) p(kind,node_id) WHERE n.kind='WorkflowTemplate' AND t.id=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active' AND p.node_id IS NOT NULL
 UNION ALL
SELECT 'Agent'::text,t."agent_id"::uuid FROM public."agent_bindings" t WHERE n.kind='Channel' AND t."channel_id"=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active'
 UNION ALL
SELECT 'Agent'::text,t."agent_id"::uuid FROM public."agent_core_documents" t WHERE n.kind='KnowledgePage' AND t."page_id"=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active'
 UNION ALL
SELECT 'PersonalAgentCoreOverlay'::text,t."id"::uuid FROM public."personal_agent_core_overlays" t WHERE n.kind='KnowledgePage' AND t."page_id"=n.node_id AND t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active'
 ) p)
 SELECT s IS NOT NULL AND (SELECT count(*)<=10000 FROM lineage) AND NOT EXISTS(
 SELECT 1 FROM lineage n WHERE NOT CASE n.kind
 WHEN 'Agent' THEN EXISTS(SELECT 1 FROM public."agents" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND ((t."agent_kind"<>'personal_assistant' AND t."visibility"<>'private') OR (s->>'principalKind'='user' AND t."owner_user_id"::text=s->>'principalId')))
 WHEN 'AgentAccessCredential' THEN EXISTS(SELECT 1 FROM public."agent_access_credentials" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentBrowser' THEN EXISTS(SELECT 1 FROM public."agent_browsers" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t."principal_user_id" IS NULL OR (s->>'principalKind'='user' AND t."principal_user_id"::text=s->>'principalId')))
 WHEN 'AgentCard' THEN EXISTS(SELECT 1 FROM public."agent_cards" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentDelegation' THEN EXISTS(SELECT 1 FROM public."agent_delegations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentLocalInferenceBinding' THEN EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentMailbox' THEN EXISTS(SELECT 1 FROM public."agent_mailboxes" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentMailboxMessage' THEN EXISTS(SELECT 1 FROM public."agent_mailbox_messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentSpecialist' THEN EXISTS(SELECT 1 FROM public."agent_specialists" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTicketWork' THEN EXISTS(SELECT 1 FROM public."agent_ticket_work" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTodo' THEN EXISTS(SELECT 1 FROM public."agent_todos" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTodoTemplate' THEN EXISTS(SELECT 1 FROM public."agent_todo_templates" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTrigger' THEN EXISTS(SELECT 1 FROM public."agent_triggers" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'AgentTriggerDelivery' THEN EXISTS(SELECT 1 FROM public."agent_trigger_deliveries" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ApprovalRequest' THEN EXISTS(SELECT 1 FROM public."approval_requests" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Attachment' THEN EXISTS(SELECT 1 FROM public."attachments" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Board' THEN EXISTS(SELECT 1 FROM public."boards" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BoardColumn' THEN EXISTS(SELECT 1 FROM public."board_columns" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BoardSource' THEN EXISTS(SELECT 1 FROM public."board_sources" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BrowserPersonalAccessGrant' THEN EXISTS(SELECT 1 FROM public."browser_personal_access_grants" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'BudgetAlert' THEN EXISTS(SELECT 1 FROM public."budget_alerts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Call' THEN EXISTS(SELECT 1 FROM public."calls" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Channel' THEN EXISTS(SELECT 1 FROM public."channels" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CloudBrowserConnection' THEN EXISTS(SELECT 1 FROM public."cloud_browser_connections" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t."scope"<>'user' OR (s->>'principalKind'='user' AND t."user_id"::text=s->>'principalId')))
 WHEN 'CloudBrowserSession' THEN EXISTS(SELECT 1 FROM public."cloud_browser_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsConversation' THEN EXISTS(SELECT 1 FROM public."comms_conversations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsEndpoint' THEN EXISTS(SELECT 1 FROM public."comms_endpoints" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsMessage' THEN EXISTS(SELECT 1 FROM public."comms_messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'CommsStream' THEN EXISTS(SELECT 1 FROM public."comms_streams" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Dashboard' THEN EXISTS(SELECT 1 FROM public."dashboards" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardDataSource' THEN EXISTS(SELECT 1 FROM public."dashboard_data_sources" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardDataset' THEN EXISTS(SELECT 1 FROM public."dashboard_datasets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardWidget' THEN EXISTS(SELECT 1 FROM public."dashboard_widgets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'DashboardWidgetSnapshot' THEN EXISTS(SELECT 1 FROM public."dashboard_widget_snapshots" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'EmailConversation' THEN EXISTS(SELECT 1 FROM public."email_conversations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'EmailMessage' THEN EXISTS(SELECT 1 FROM public."email_messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutionEnvironmentInstance' THEN EXISTS(SELECT 1 FROM public."execution_environment_instances" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutionEnvironmentTemplate' THEN EXISTS(SELECT 1 FROM public."execution_environment_templates" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Executor' THEN EXISTS(SELECT 1 FROM public."executors" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorBinding' THEN EXISTS(SELECT 1 FROM public."executor_bindings" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorCapabilityRevision' THEN EXISTS(SELECT 1 FROM public."executor_capability_revisions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorCommand' THEN EXISTS(SELECT 1 FROM public."executor_commands" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorContinuation' THEN EXISTS(SELECT 1 FROM public."executor_continuations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorConversationLease' THEN EXISTS(SELECT 1 FROM public."executor_conversation_leases" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorSession' THEN EXISTS(SELECT 1 FROM public."executor_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ExecutorStandingPolicy' THEN EXISTS(SELECT 1 FROM public."executor_standing_policies" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'InferenceResourceAdmission' THEN EXISTS(SELECT 1 FROM public."inference_resource_admissions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Iteration' THEN EXISTS(SELECT 1 FROM public."iterations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgePage' THEN EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgePageAnnotation' THEN EXISTS(SELECT 1 FROM public."knowledge_page_annotations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgePageVersion' THEN EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'KnowledgeSpace' THEN EXISTS(SELECT 1 FROM public."knowledge_spaces" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'LocalInferenceAttempt' THEN EXISTS(SELECT 1 FROM public."local_inference_attempts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'LocalInferenceHost' THEN EXISTS(SELECT 1 FROM public."local_inference_hosts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'MailboxConnection' THEN EXISTS(SELECT 1 FROM public."mailbox_connections" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t."owner_user_id" IS NULL OR (s->>'principalKind'='user' AND t."owner_user_id"::text=s->>'principalId')))
 WHEN 'McpCatalogEntry' THEN EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active') OR (t.isolation_state='active' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=s->>'organizationId') AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')) AND (t.visibility='public' AND t.status='published' OR (s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')))
 WHEN 'McpServerInstance' THEN EXISTS(SELECT 1 FROM public."mcp_server_instances" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (t.scope_type<>'user' OR (s->>'principalKind'='user' AND t.scope_id::text=s->>'principalId')))
 WHEN 'Message' THEN EXISTS(SELECT 1 FROM public."messages" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'OutcomeJob' THEN EXISTS(SELECT 1 FROM public."outcome_jobs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'OutcomeJobSetupRevision' THEN EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'PersonalAgentCoreOverlay' THEN EXISTS(SELECT 1 FROM public."personal_agent_core_overlays" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND (s->>'principalKind'='user' AND t."user_id"::text=s->>'principalId'))
 WHEN 'Plan' THEN EXISTS(SELECT 1 FROM public."plans" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'PlanStep' THEN EXISTS(SELECT 1 FROM public."plan_steps" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'PolicyRule' THEN EXISTS(SELECT 1 FROM public."policy_rules" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active') OR (t.isolation_state='active' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=s->>'organizationId') AND t.data_kind IN ('ORG_ACCESS_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')) AND true)
 WHEN 'Project' THEN EXISTS(SELECT 1 FROM public."projects" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Run' THEN EXISTS(SELECT 1 FROM public."runs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'RunCheckpoint' THEN EXISTS(SELECT 1 FROM public."run_checkpoints" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'RunDocumentSession' THEN EXISTS(SELECT 1 FROM public."run_document_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Secret' THEN EXISTS(SELECT 1 FROM public."secrets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Task' THEN EXISTS(SELECT 1 FROM public."tasks" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskChecklist' THEN EXISTS(SELECT 1 FROM public."task_checklists" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskComment' THEN EXISTS(SELECT 1 FROM public."task_comments" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskEvent' THEN EXISTS(SELECT 1 FROM public."task_events" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskFieldDefinition' THEN EXISTS(SELECT 1 FROM public."task_field_definitions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskLabel' THEN EXISTS(SELECT 1 FROM public."task_labels" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskSet' THEN EXISTS(SELECT 1 FROM public."task_sets" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskSetAttempt' THEN EXISTS(SELECT 1 FROM public."task_set_attempts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskSetItem' THEN EXISTS(SELECT 1 FROM public."task_set_items" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'TaskType' THEN EXISTS(SELECT 1 FROM public."task_types" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Thought' THEN EXISTS(SELECT 1 FROM public."thoughts" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'Thread' THEN EXISTS(SELECT 1 FROM public."threads" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ToolCall' THEN EXISTS(SELECT 1 FROM public."tool_calls" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'ToolRegistryEntry' THEN EXISTS(SELECT 1 FROM public."tool_registry_entries" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active') OR (t.isolation_state='active' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=s->>'organizationId') AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')) AND true)
 WHEN 'VoiceSession' THEN EXISTS(SELECT 1 FROM public."voice_sessions" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowInstallation' THEN EXISTS(SELECT 1 FROM public."workflow_installations" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowRun' THEN EXISTS(SELECT 1 FROM public."workflow_runs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowStepRun' THEN EXISTS(SELECT 1 FROM public."workflow_step_runs" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 WHEN 'WorkflowTemplate' THEN EXISTS(SELECT 1 FROM public."workflow_templates" t WHERE t.id=n.node_id AND ((t."organization_id"::text=s->>'organizationId' AND t."team_id"::text=s->>'teamId' AND t.isolation_state='active')) AND true)
 ELSE false END) FROM original
$privacy$;
ALTER TABLE public.mcp_catalog_entries ADD COLUMN api_key_configuration_valid boolean NOT NULL DEFAULT false;
CREATE FUNCTION security.capture_mcp_private_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE s jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
  RAISE EXCEPTION 'Original MCP owner is immutable' USING ERRCODE='23514'; END IF;
 IF NEW.visibility='private' OR NEW.status<>'published' THEN
  s:=security.verified_scope();
  IF s->>'principalKind' IS DISTINCT FROM 'user' OR NEW.owner_user_id::text IS DISTINCT FROM s->>'principalId' THEN
   RAISE EXCEPTION 'Private MCP owner refused' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.api_key_configuration_valid:=COALESCE(NEW.auth_method='api_key' AND jsonb_typeof(NEW.auth_config)='object'
  AND NEW.auth_config->>'method'='api_key' AND jsonb_typeof(NEW.auth_config->'headerName')='string'
  AND length(NEW.auth_config->>'headerName')>0 AND jsonb_typeof(NEW.auth_config->'valuePrefix')='string',false);
 RETURN NEW;
END $owner$;
REVOKE ALL ON FUNCTION security.capture_mcp_private_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_private_owner() TO nessie_runtime;
CREATE TRIGGER isolation_020_private_mcp_owner BEFORE INSERT OR UPDATE ON public.mcp_catalog_entries
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_private_owner();
CREATE POLICY mcp_original_owner ON public.mcp_catalog_entries AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING((visibility='public' AND status='published') OR (security.verified_scope()->>'principalKind'='user'
  AND owner_user_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK((visibility='public' AND status='published') OR (security.verified_scope()->>'principalKind'='user'
  AND owner_user_id::text=security.verified_scope()->>'principalId'));
CREATE POLICY mcp_original_owner ON public.mcp_server_instances AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(scope_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND scope_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK(scope_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND scope_id::text=security.verified_scope()->>'principalId'));
CREATE POLICY mcp_original_owner ON public.mcp_server_credential_overrides AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(principal_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND principal_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK(principal_type<>'user' OR (security.verified_scope()->>'principalKind'='user'
  AND principal_id::text=security.verified_scope()->>'principalId'));
GRANT SELECT(visibility,status,owner_user_id) ON public.mcp_catalog_entries TO nessie_reference_guard_owner;
GRANT SELECT(scope_type,scope_id) ON public.mcp_server_instances TO nessie_reference_guard_owner;

ALTER TABLE public.mcp_oauth_states ADD COLUMN actor_id uuid, ADD COLUMN instance_id uuid,
 ADD COLUMN original_session_id uuid, ADD COLUMN original_scope_generation bigint, ADD COLUMN original_subject_version bigint,
 ADD COLUMN client_secret_ref text;
ALTER TABLE public.mcp_oauth_states ADD CONSTRAINT iso34_original_oauth_pair CHECK(isolation_state<>'active'
 OR (actor_id IS NOT NULL AND instance_id IS NOT NULL AND original_session_id IS NOT NULL
 AND original_scope_generation IS NOT NULL AND original_subject_version IS NOT NULL
 AND original_scope_generation>=0 AND original_subject_version>=0)) NOT VALID;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_states',jsonb_build_object('tokenDigest',encode(public.digest(token,'sha256'),'hex')),
  'MCP_ORIGINAL_STATE_UNPROVEN' FROM public.mcp_oauth_states WHERE isolation_state='active' AND original_session_id IS NULL;
CREATE FUNCTION security.capture_mcp_oauth_original() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $state$
DECLARE s jsonb:=security.verified_scope(); k text; a jsonb; p jsonb:=NEW.payload;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.payload IS DISTINCT FROM OLD.payload OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
   OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.instance_id IS DISTINCT FROM OLD.instance_id
   OR NEW.original_session_id IS DISTINCT FROM OLD.original_session_id
   OR NEW.original_scope_generation IS DISTINCT FROM OLD.original_scope_generation
   OR NEW.original_subject_version IS DISTINCT FROM OLD.original_subject_version
   OR NEW.client_secret_ref IS DISTINCT FROM OLD.client_secret_ref THEN
   RAISE EXCEPTION 'Original OAuth state is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF s IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR jsonb_typeof(p)<>'object' OR jsonb_typeof(p->'originalAuthority')<>'object'
  OR p->>'actorId' IS DISTINCT FROM s->>'principalId' OR p->>'organizationId' IS DISTINCT FROM s->>'organizationId'
  OR p->>'teamId' IS DISTINCT FROM s->>'teamId' OR COALESCE(p->>'mode','') NOT IN ('static','dynamic')
  OR jsonb_typeof(p->'redirectUri') IS DISTINCT FROM 'string' OR length(p->>'redirectUri')=0
  OR jsonb_typeof(p->'codeVerifier') IS DISTINCT FROM 'string' OR length(p->>'codeVerifier')=0
  OR NEW.expires_at<=statement_timestamp() OR NEW.expires_at>statement_timestamp()+interval '10 minutes' THEN
  RAISE EXCEPTION 'Original OAuth state refused' USING ERRCODE='23514'; END IF;
 FOR k IN SELECT jsonb_object_keys(p) LOOP
  IF k NOT IN ('instanceId','organizationId','teamId','actorId','originalAuthority','mode','redirectUri','codeVerifier',
   'clientId','clientSecretRef','tokenEndpoint','resource','transportUrl') THEN
   RAISE EXCEPTION 'Unknown OAuth state shape' USING ERRCODE='23514'; END IF;
 END LOOP;
 a:=p->'originalAuthority';
 IF a IS DISTINCT FROM jsonb_build_object('kind','human_session','ref',s->>'authorityRef',
   'fence',s->>'authorityFence','subjectVersion',s->>'subjectVersion') THEN
  RAISE EXCEPTION 'Original OAuth authority refused' USING ERRCODE='23514'; END IF;
 FOR k IN SELECT jsonb_object_keys(p) LOOP
  IF k<>'originalAuthority' AND jsonb_typeof(p->k) IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'OAuth state field refused' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF p->>'mode'='dynamic' AND (COALESCE(p->>'clientId','')='' OR COALESCE(p->>'tokenEndpoint','')='') THEN
  RAISE EXCEPTION 'Dynamic OAuth state refused' USING ERRCODE='23514'; END IF;
 IF (NEW.actor_id IS NOT NULL AND NEW.actor_id::text<>s->>'principalId')
  OR (NEW.instance_id IS NOT NULL AND NEW.instance_id::text IS DISTINCT FROM p->>'instanceId')
  OR (NEW.original_session_id IS NOT NULL AND NEW.original_session_id::text<>s->>'authorityRef')
  OR (NEW.original_scope_generation IS NOT NULL AND NEW.original_scope_generation::text<>s->>'authorityFence')
  OR (NEW.original_subject_version IS NOT NULL AND NEW.original_subject_version::text<>s->>'subjectVersion')
  OR (NEW.client_secret_ref IS NOT NULL AND NEW.client_secret_ref IS DISTINCT FROM p->>'clientSecretRef')
  OR NOT security.private_pa_mcp_server_instances_visible((p->>'instanceId')::uuid) THEN
  RAISE EXCEPTION 'Original OAuth target refused' USING ERRCODE='23514'; END IF;
 NEW.actor_id:=(s->>'principalId')::uuid; NEW.instance_id:=(p->>'instanceId')::uuid;
 NEW.original_session_id:=(s->>'authorityRef')::uuid;
 NEW.original_scope_generation:=(s->>'authorityFence')::bigint;
 NEW.original_subject_version:=(s->>'subjectVersion')::bigint;
 NEW.client_secret_ref:=p->>'clientSecretRef';
 IF NEW.client_secret_ref IS NOT NULL AND NOT security.mcp_secret_visible(NEW.client_secret_ref) THEN
  RAISE EXCEPTION 'Original OAuth client refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $state$;
REVOKE ALL ON FUNCTION security.capture_mcp_oauth_original() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_oauth_original() TO nessie_runtime;
CREATE TRIGGER isolation_020_original_oauth_state BEFORE INSERT OR UPDATE ON public.mcp_oauth_states
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_oauth_original();
CREATE FUNCTION security.mcp_oauth_original_visible(target_token text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $state$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_states t CROSS JOIN original WHERE t.token=target_token
  AND t.isolation_state='active' AND t.expires_at>statement_timestamp() AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND s->>'principalKind'='user' AND s->>'authorityKind'='human_session'
  AND t.actor_id::text=s->>'principalId' AND t.original_session_id::text=s->>'authorityRef'
  AND t.original_scope_generation::text=s->>'authorityFence' AND t.original_subject_version::text=s->>'subjectVersion'
  AND security.private_pa_mcp_server_instances_visible(t.instance_id)),false)
$state$;
ALTER FUNCTION security.mcp_oauth_original_visible(text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_oauth_original_visible(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_oauth_original_visible(text) TO nessie_runtime;
GRANT SELECT(token,organization_id,team_id,isolation_state,actor_id,instance_id,original_session_id,
 original_scope_generation,original_subject_version,expires_at,client_secret_ref) ON public.mcp_oauth_states
 TO nessie_reference_guard_owner;
CREATE POLICY mcp_oauth_metadata ON public.mcp_oauth_states TO nessie_reference_guard_owner USING(true);
CREATE POLICY mcp_original_owner ON public.mcp_oauth_states AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user' AND security.verified_scope()->>'authorityKind'='human_session'
  AND actor_id::text=security.verified_scope()->>'principalId'
  AND original_session_id::text=security.verified_scope()->>'authorityRef'
  AND original_scope_generation::text=security.verified_scope()->>'authorityFence'
  AND original_subject_version::text=security.verified_scope()->>'subjectVersion'
  AND expires_at>statement_timestamp() AND security.private_pa_mcp_server_instances_visible(instance_id)) WITH CHECK(security.verified_scope()->>'principalKind'='user' AND security.verified_scope()->>'authorityKind'='human_session'
  AND actor_id::text=security.verified_scope()->>'principalId'
  AND original_session_id::text=security.verified_scope()->>'authorityRef'
  AND original_scope_generation::text=security.verified_scope()->>'authorityFence'
  AND original_subject_version::text=security.verified_scope()->>'subjectVersion'
  AND expires_at>statement_timestamp() AND security.private_pa_mcp_server_instances_visible(instance_id));
ALTER TABLE public.mcp_oauth_states ADD CONSTRAINT iso34_oauth_instance_exists FOREIGN KEY(instance_id)
 REFERENCES public.mcp_server_instances(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.mcp_oauth_secret ADD COLUMN owner_user_id uuid, ADD COLUMN credential_audience text,
 ADD COLUMN credential_placement_id uuid;
ALTER TABLE public.mcp_oauth_clients ADD COLUMN registration_metadata_safe boolean NOT NULL DEFAULT false;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_clients',jsonb_build_object('id',id),'MCP_REGISTRATION_METADATA_UNPROVEN'
 FROM public.mcp_oauth_clients WHERE isolation_state='active';
ALTER TABLE public.mcp_oauth_secret ADD CONSTRAINT iso34_secret_audience CHECK(isolation_state<>'active'
 OR (owner_user_id IS NOT NULL AND ((credential_audience='private' AND credential_placement_id IS NULL)
 OR (credential_audience IN ('mcp_api_key','mcp_team_client','hubspot') AND credential_placement_id IS NOT NULL)))) NOT VALID;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_secret',jsonb_build_object('ref',ref),'MCP_ORIGINAL_MINT_UNPROVEN'
 FROM public.mcp_oauth_secret WHERE isolation_state='active' AND owner_user_id IS NULL;
CREATE FUNCTION security.capture_mcp_secret_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $secret$
DECLARE s jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id OR
   ((NEW.credential_audience IS DISTINCT FROM OLD.credential_audience
     OR NEW.credential_placement_id IS DISTINCT FROM OLD.credential_placement_id)
    AND current_user<>'nessie_auth_broker_owner') THEN
   RAISE EXCEPTION 'Original secret audience is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 s:=security.verified_scope();
 IF s IS NULL OR s->>'principalKind'<>'user' OR (NEW.owner_user_id IS NOT NULL
  AND NEW.owner_user_id::text<>s->>'principalId') OR NEW.credential_placement_id IS NOT NULL
  OR (NEW.credential_audience IS NOT NULL AND NEW.credential_audience<>'private') THEN
  RAISE EXCEPTION 'Original secret mint refused' USING ERRCODE='23514'; END IF;
 NEW.owner_user_id:=(s->>'principalId')::uuid; NEW.credential_audience:='private'; RETURN NEW;
END $secret$;
REVOKE ALL ON FUNCTION security.capture_mcp_secret_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_secret_owner() TO nessie_runtime;
CREATE TRIGGER isolation_020_original_secret_owner BEFORE INSERT OR UPDATE ON public.mcp_oauth_secret
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_secret_owner();
CREATE FUNCTION security.mcp_secret_visible(target_ref text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $secret$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_secret t CROSS JOIN original WHERE t.ref=target_ref
  AND t.isolation_state='active' AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND ((s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')
   OR (t.credential_audience='mcp_api_key' AND EXISTS(SELECT 1 FROM public.mcp_server_instances i
    JOIN public.mcp_catalog_entries c ON c.id=i.catalog_entry_id WHERE i.id=t.credential_placement_id
     AND i.credential_ref=t.ref AND i.scope_type NOT IN ('user','system') AND i.isolation_state='active'
     AND i.organization_id=t.organization_id AND i.team_id=t.team_id AND c.api_key_configuration_valid
     AND c.isolation_state='active' AND security.private_pa_mcp_server_instances_visible(i.id)))
   OR (t.credential_audience='mcp_team_client' AND EXISTS(SELECT 1 FROM public.mcp_oauth_clients c
    WHERE c.id=t.credential_placement_id AND c.client_secret_ref=t.ref AND c.data_kind='TEAM_CLIENT'
     AND c.isolation_state='active' AND c.registration_metadata_safe
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id))
   OR (t.credential_audience='hubspot' AND EXISTS(SELECT 1 FROM public.hubspot_sync_connections c
    WHERE c.id=t.credential_placement_id AND c.connection_ref=t.ref AND c.isolation_state='active'
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id)))),false)
$secret$;
ALTER FUNCTION security.mcp_secret_visible(text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_secret_visible(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_secret_visible(text) TO nessie_runtime,nessie_reference_guard_owner;
GRANT SELECT(ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id)
 ON public.mcp_oauth_secret TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,catalog_entry_id,scope_type,scope_id,credential_ref)
 ON public.mcp_server_instances TO nessie_reference_guard_owner;
GRANT SELECT(id,api_key_configuration_valid) ON public.mcp_catalog_entries TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,client_secret_ref,registration_metadata_safe)
 ON public.mcp_oauth_clients TO nessie_reference_guard_owner;
CREATE POLICY mcp_secret_metadata ON public.mcp_oauth_secret TO nessie_reference_guard_owner USING(true);
CREATE POLICY mcp_client_metadata ON public.mcp_oauth_clients TO nessie_reference_guard_owner USING(true);
CREATE POLICY mcp_original_owner ON public.mcp_oauth_secret AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING((security.verified_scope()->>'principalKind'='user'
 AND owner_user_id::text=security.verified_scope()->>'principalId') OR security.mcp_secret_visible(ref)) WITH CHECK((security.verified_scope()->>'principalKind'='user'
 AND owner_user_id::text=security.verified_scope()->>'principalId') OR security.mcp_secret_visible(ref));

-- The signed AUTH frame, live original session, fresh role, immutable mint owner,
-- and exact approved placement are all required. No secret bytes are granted.
GRANT SELECT(ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id)
 ON public.mcp_oauth_secret TO nessie_auth_broker_owner;
GRANT UPDATE(credential_audience,credential_placement_id) ON public.mcp_oauth_secret TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,catalog_entry_id,scope_type,scope_id,credential_ref)
 ON public.mcp_server_instances TO nessie_auth_broker_owner;
GRANT SELECT(id,isolation_state,organization_id,team_id,data_kind,api_key_configuration_valid,visibility,status)
 ON public.mcp_catalog_entries TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,client_secret_ref,registration_metadata_safe)
 ON public.mcp_oauth_clients TO nessie_auth_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,connection_ref)
 ON public.hubspot_sync_connections TO nessie_auth_broker_owner;
CREATE POLICY mcp_publication_metadata ON public.mcp_oauth_secret TO nessie_auth_broker_owner USING(true) WITH CHECK(true);
CREATE POLICY mcp_publication_metadata ON public.mcp_server_instances TO nessie_auth_broker_owner USING(true);
CREATE POLICY mcp_publication_metadata ON public.mcp_catalog_entries TO nessie_auth_broker_owner USING(true);
CREATE POLICY mcp_publication_metadata ON public.mcp_oauth_clients TO nessie_auth_broker_owner USING(true);
CREATE POLICY mcp_publication_metadata ON public.hubspot_sync_connections TO nessie_auth_broker_owner USING(true);

CREATE FUNCTION security.mcp_api_key_catalog_valid(target_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $catalog$
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=target_id
  AND c.isolation_state='active' AND c.api_key_configuration_valid
  AND security.private_pa_mcp_catalog_entries_visible(c.id)),false)
$catalog$;
ALTER FUNCTION security.mcp_api_key_catalog_valid(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_api_key_catalog_valid(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_api_key_catalog_valid(uuid) TO nessie_runtime;

CREATE FUNCTION security.mcp_credential_reference_allowed(target_ref text,personal boolean,target_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $placement$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_oauth_secret t CROSS JOIN original WHERE t.ref=target_ref
  AND t.isolation_state='active' AND t.organization_id::text=s->>'organizationId' AND t.team_id::text=s->>'teamId'
  AND ((t.credential_audience='private' AND s->>'principalKind'='user' AND t.owner_user_id::text=s->>'principalId')
    OR (NOT personal AND t.credential_placement_id=target_id AND security.mcp_secret_visible(t.ref)))),false)
$placement$;
ALTER FUNCTION security.mcp_credential_reference_allowed(text,boolean,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.mcp_credential_reference_allowed(text,boolean,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_credential_reference_allowed(text,boolean,uuid) TO nessie_runtime;
CREATE FUNCTION security.capture_mcp_credential_placement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $placement$
DECLARE personal boolean; allowed boolean; r text; target_id uuid; k text; v jsonb;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='mcp_server_instances' THEN
  IF TG_OP='UPDATE' AND (NEW.scope_type IS DISTINCT FROM OLD.scope_type OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
    OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id) THEN
   RAISE EXCEPTION 'Original MCP placement is immutable' USING ERRCODE='23514'; END IF;
  personal:=NEW.scope_type='user'; r:=NEW.credential_ref; target_id:=NEW.id;
  IF r IS NULL THEN RETURN NEW; END IF;
  allowed:=security.mcp_api_key_catalog_valid(NEW.catalog_entry_id);
  IF NOT personal AND NOT COALESCE(allowed,false) THEN
   RAISE EXCEPTION 'Shared personal credential refused' USING ERRCODE='23514'; END IF;
  -- The two fixed operator names resolve outside the encrypted store. They are
  -- allowed solely for an already attested public descriptor, never a Team draft.
  IF r IN ('DEEPSIGNAL_MCP_APP_KEY','LEDGER_PROXY_TOKEN') AND NOT personal AND EXISTS(
   SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=NEW.catalog_entry_id AND c.team_id IS NULL
    AND c.data_kind='PLATFORM_DESCRIPTOR' AND c.control_provenance_digest ~ '^[0-9a-f]{64}$'
    AND c.visibility='public' AND c.status='published') THEN RETURN NEW; END IF;
 ELSIF TG_TABLE_NAME='mcp_server_credential_overrides' THEN
  IF TG_OP='UPDATE' AND (NEW.instance_id IS DISTINCT FROM OLD.instance_id OR NEW.principal_type IS DISTINCT FROM OLD.principal_type
    OR NEW.principal_id IS DISTINCT FROM OLD.principal_id) THEN
   RAISE EXCEPTION 'Original MCP principal is immutable' USING ERRCODE='23514'; END IF;
  personal:=NEW.principal_type='user'; r:=NEW.credential_ref; target_id:=NEW.instance_id;
  SELECT security.mcp_api_key_catalog_valid(i.catalog_entry_id) INTO allowed FROM public.mcp_server_instances i WHERE i.id=NEW.instance_id;
  IF NOT personal AND NOT COALESCE(allowed,false) THEN
   RAISE EXCEPTION 'Shared personal credential refused' USING ERRCODE='23514'; END IF;
 ELSE
  IF jsonb_typeof(NEW.metadata) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'Closed registration metadata required' USING ERRCODE='23514'; END IF;
  FOR k,v IN SELECT key,value FROM jsonb_each(NEW.metadata) LOOP
   IF (CASE
    WHEN k IN ('client_id','client_name','token_endpoint_auth_method','scope') THEN jsonb_typeof(v)<>'string'
    WHEN k IN ('client_id_issued_at','client_secret_expires_at') THEN
     CASE WHEN jsonb_typeof(v)='number' THEN v::text::numeric<0 OR trunc(v::text::numeric)<>v::text::numeric ELSE true END
    WHEN k IN ('redirect_uris','grant_types','response_types') THEN
     CASE WHEN jsonb_typeof(v)='array' THEN EXISTS(SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e)<>'string') ELSE true END
    ELSE true END) THEN
    RAISE EXCEPTION 'Closed registration metadata refused' USING ERRCODE='23514'; END IF;
  END LOOP;
  IF NEW.metadata ? 'client_id' AND NEW.metadata->>'client_id' IS DISTINCT FROM NEW.client_id THEN
   RAISE EXCEPTION 'Original registered client refused' USING ERRCODE='23514'; END IF;
  NEW.registration_metadata_safe:=true;
  personal:=false; r:=NEW.client_secret_ref; target_id:=NEW.id; IF r IS NULL THEN RETURN NEW; END IF;
 END IF;
 IF NOT security.mcp_credential_reference_allowed(r,personal,target_id) THEN
  RAISE EXCEPTION 'Original credential reference refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $placement$;
REVOKE ALL ON FUNCTION security.capture_mcp_credential_placement() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_mcp_credential_placement() TO nessie_runtime;
CREATE TRIGGER isolation_020_original_credential BEFORE INSERT OR UPDATE ON public.mcp_server_instances
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_placement();
CREATE TRIGGER isolation_020_original_credential BEFORE INSERT OR UPDATE ON public.mcp_server_credential_overrides
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_placement();
CREATE TRIGGER isolation_020_original_credential BEFORE INSERT OR UPDATE ON public.mcp_oauth_clients
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_placement();
CREATE POLICY mcp_registration_metadata_safe ON public.mcp_oauth_clients AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(registration_metadata_safe) WITH CHECK(registration_metadata_safe);

-- Personal Assistant homes have their own existing exact key and system type.
CREATE OR REPLACE FUNCTION public.reject_private_agent_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,security AS $binding$
DECLARE a record; c record; s jsonb:=security.verified_scope(); private_personal boolean;
BEGIN
 SELECT id,agent_kind,organization_id,team_id,owner_user_id,visibility INTO a FROM public.agents WHERE id=NEW.agent_id;
 IF NOT FOUND OR s IS NULL THEN RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 SELECT id,organization_id,team_id,type,visibility,system_channel_type,dm_key INTO c FROM public.channels WHERE id=NEW.channel_id;
 IF NOT FOUND OR c.organization_id IS DISTINCT FROM a.organization_id OR c.team_id IS DISTINCT FROM a.team_id
  OR c.organization_id::text IS DISTINCT FROM s->>'organizationId' OR c.team_id::text IS DISTINCT FROM s->>'teamId' THEN
  RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 private_personal:=a.agent_kind='personal_assistant';
 IF NEW.principal_user_id IS NOT NULL OR private_personal THEN
  IF NOT private_personal OR s->>'principalKind' IS DISTINCT FROM 'user'
   OR NEW.principal_user_id::text IS DISTINCT FROM s->>'principalId'
   OR a.owner_user_id IS DISTINCT FROM NEW.principal_user_id
   OR c.system_channel_type IS DISTINCT FROM 'personal_assistant'
   OR c.dm_key IS DISTINCT FROM 'pa:'||a.organization_id::text||':'||a.owner_user_id::text THEN
   RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 END IF;
 IF a.visibility='private' OR private_personal THEN
  IF s->>'principalKind' IS DISTINCT FROM 'user' OR a.owner_user_id::text IS DISTINCT FROM s->>'principalId'
   OR c.type<>'dm' OR c.visibility<>'private'
   OR (NOT private_personal AND (c.system_channel_type IS NOT NULL
     OR c.dm_key IS DISTINCT FROM 'agent:'||a.organization_id::text||':'||a.owner_user_id::text||':'||a.id::text))
   OR (SELECT count(*) FROM public.channel_members m WHERE m.channel_id=c.id AND m.organization_id=c.organization_id
     AND m.team_id=c.team_id AND m.isolation_state='active')<>1
   OR NOT EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=c.id AND m.user_id=a.owner_user_id
     AND m.organization_id=c.organization_id AND m.team_id=c.team_id AND m.isolation_state='active') THEN
   RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $binding$;

CREATE OR REPLACE FUNCTION security.guard_content_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE scope jsonb; row_data jsonb := to_jsonb(NEW); previous jsonb;
  org_column text := TG_ARGV[0]; team_column text := TG_ARGV[1]; default_kind text := TG_ARGV[2];
BEGIN
  -- Explicit offline migration role only; never an application/system GUC.
  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='mcp_oauth_secret' AND TG_OP='UPDATE' AND current_user='nessie_auth_broker_owner' THEN
   IF security.current_control()->>'operation' IN ('auth_publish_mcp_api_key_secret',
     'auth_publish_mcp_team_client_secret','auth_publish_hubspot_secret')
    AND (to_jsonb(NEW)-ARRAY['credential_audience','credential_placement_id'])
     IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['credential_audience','credential_placement_id']) THEN
    RETURN NEW;
   END IF;
  END IF;
  IF TG_OP='UPDATE' THEN
    previous := to_jsonb(OLD);
    IF row_data->org_column IS DISTINCT FROM previous->org_column
      OR row_data->team_column IS DISTINCT FROM previous->team_column
      OR row_data->'isolation_state' IS DISTINCT FROM previous->'isolation_state'
      OR row_data->'data_kind' IS DISTINCT FROM previous->'data_kind'
      OR row_data->'control_provenance_digest' IS DISTINCT FROM previous->'control_provenance_digest' THEN
      RAISE EXCEPTION 'Immutable isolation ownership' USING ERRCODE='23514';
    END IF;
  END IF;
  IF current_user='nessie_dispatch_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE' THEN
    IF to_regprocedure('security.dispatch_queue_transition_permitted(jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Dispatch transition authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.dispatch_queue_transition_permitted(previous,row_data) THEN
      RAISE EXCEPTION 'Dispatch transition refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_policy_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ((TG_TABLE_NAME='inference_providers' AND row_data->>'data_kind'='ORG_PROVIDER_POLICY') OR (TG_TABLE_NAME='inference_credential_bindings' AND row_data->>'data_kind'='ORG_BROKER_CREDENTIAL') OR (TG_TABLE_NAME='inference_models' AND row_data->>'data_kind'='ORG_MODEL_POLICY') OR (TG_TABLE_NAME='inference_routing_profiles' AND row_data->>'data_kind'='ORG_ROUTING_POLICY') OR (TG_TABLE_NAME='inference_routing_profile_revisions' AND row_data->>'data_kind'='ORG_POLICY_REVISION') OR (TG_TABLE_NAME='policy_rules' AND row_data->>'data_kind'='ORG_ACCESS_POLICY') OR (TG_TABLE_NAME='policy_bindings' AND row_data->>'data_kind'='ORG_ACCESS_BINDING') OR (TG_TABLE_NAME='budgets' AND row_data->>'data_kind'='ORG_CAP_POLICY') OR (TG_TABLE_NAME='model_pricing_profiles' AND row_data->>'data_kind'='APPROVED_RATE_POLICY') OR (TG_TABLE_NAME='email_domains' AND row_data->>'data_kind'='ORG_DOMAIN_AUTHORITY') OR (TG_TABLE_NAME='scoped_settings' AND row_data->>'data_kind'='ORG_ACCESS_SETTING') OR (TG_TABLE_NAME='local_inference_policy_versions' AND row_data->>'data_kind'='ORG_POLICY_VERSION')) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{64}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure('security.policy_control_write_permitted(text,text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.policy_control_write_permitted(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{"isolation_state":"active"}'::jsonb); END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_descriptor_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ((TG_TABLE_NAME='tool_registry_entries' AND row_data->>'data_kind'='PLATFORM_DESCRIPTOR') OR (TG_TABLE_NAME='mcp_catalog_entries' AND row_data->>'data_kind'='PLATFORM_DESCRIPTOR') OR (TG_TABLE_NAME='mcp_server_health' AND row_data->>'data_kind'='PUBLIC_DESCRIPTOR_HEALTH') OR (TG_TABLE_NAME='mcp_oauth_clients' AND row_data->>'data_kind'='ISSUER_REGISTRATION')) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{64}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure('security.descriptor_control_write_permitted(text,text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.descriptor_control_write_permitted(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{"isolation_state":"active"}'::jsonb); END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_auth_broker_owner' AND TG_TABLE_SCHEMA='public' AND TG_OP='UPDATE'
    AND TG_TABLE_NAME IN ('agent_triggers','workflow_installations','outcome_jobs','task_sets','agent_todos','agent_reminders','agent_ticket_work','gmail_draft_actions','dashboard_data_sources','board_sources','comms_connections','comms_endpoints','comms_meta_page_connections','product_integration_runs','product_team_enablements','executor_standing_policies','mailbox_send_actions')
    AND row_data-ARRAY['source_authority_ref','source_authority_fence']
      IS NOT DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
    IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,row_data) THEN
      RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  scope := security.require_team_scope();
  IF (row_data->>org_column IS NOT NULL AND row_data->>org_column<>scope->>'organizationId')
    OR (row_data->>team_column IS NOT NULL AND row_data->>team_column<>scope->>'teamId') THEN
    RAISE EXCEPTION 'Owner mismatch' USING ERRCODE='23514';
  END IF;
  IF default_kind<>'' AND row_data->>'data_kind' IS NOT NULL AND row_data->>'data_kind'<>default_kind THEN
    RAISE EXCEPTION 'Serving writes require the private kind' USING ERRCODE='23514';
  END IF;
  IF row_data->>'control_provenance_digest' IS NOT NULL THEN
    RAISE EXCEPTION 'Serving writes cannot supply control provenance' USING ERRCODE='23514';
  END IF;
  row_data := row_data || jsonb_build_object(org_column,scope->>'organizationId',team_column,scope->>'teamId','isolation_state','active');
  IF default_kind<>'' THEN row_data := row_data || jsonb_build_object('data_kind',default_kind); END IF;
  NEW := jsonb_populate_record(NEW,row_data);
  RETURN NEW;
END $owner$;

CREATE FUNCTION security.auth_publish_mcp_api_key_secret(input jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $publish$
 DECLARE control jsonb:=security.require_control(input,'auth_publish_mcp_api_key_secret','nessie_auth_control');
  original jsonb; r record; target_id uuid:=(input->>'instanceId')::uuid;
 BEGIN
  IF jsonb_typeof(input)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k
   WHERE k NOT IN ('secretRef','instanceId','_controlAssertion'))
   OR NOT input ?& ARRAY['secretRef','instanceId'] THEN
   RAISE EXCEPTION 'Closed publication input required' USING ERRCODE='42501'; END IF;
  IF control->>'kind' IS DISTINCT FROM 'interactive_session' THEN
   RAISE EXCEPTION 'Original human placement required' USING ERRCODE='42501'; END IF;
  original:=security.inspect_current_session();
  IF original IS NULL OR COALESCE(control->>'uoaOrganizationRole',original->>'localOrganizationRole','') NOT IN ('owner','admin') THEN
   RAISE EXCEPTION 'Fresh placement authority refused' USING ERRCODE='42501'; END IF;
  SELECT ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id
   INTO r FROM public.mcp_oauth_secret WHERE ref=input->>'secretRef' FOR UPDATE;
  IF r.ref IS NULL OR r.isolation_state<>'active' OR r.owner_user_id::text IS DISTINCT FROM original->>'principalId'
   OR r.organization_id::text IS DISTINCT FROM original->>'organizationId' OR r.team_id::text IS DISTINCT FROM original->>'teamId'
   OR (r.credential_audience<>'private' AND (r.credential_audience<>'mcp_api_key' OR r.credential_placement_id IS DISTINCT FROM target_id))
   OR NOT EXISTS(SELECT 1 FROM public.mcp_server_instances t WHERE t.id=target_id AND t.organization_id=r.organization_id
    AND t.team_id=r.team_id AND t.isolation_state='active' AND t.credential_ref=r.ref AND t.scope_type NOT IN ('user','system') AND EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=t.catalog_entry_id AND c.isolation_state='active' AND c.api_key_configuration_valid AND c.visibility='public' AND c.status='published')) THEN
   RAISE EXCEPTION 'Exact approved placement refused' USING ERRCODE='42501'; END IF;
  UPDATE public.mcp_oauth_secret SET credential_audience='mcp_api_key',credential_placement_id=target_id WHERE ref=r.ref;
  RETURN jsonb_build_object('published',true);
 END $publish$;
 ALTER FUNCTION security.auth_publish_mcp_api_key_secret(jsonb) OWNER TO nessie_auth_broker_owner;
 REVOKE ALL ON FUNCTION security.auth_publish_mcp_api_key_secret(jsonb) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION security.auth_publish_mcp_api_key_secret(jsonb) TO nessie_auth_control;
CREATE FUNCTION security.auth_publish_mcp_team_client_secret(input jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $publish$
 DECLARE control jsonb:=security.require_control(input,'auth_publish_mcp_team_client_secret','nessie_auth_control');
  original jsonb; r record; target_id uuid:=(input->>'clientId')::uuid;
 BEGIN
  IF jsonb_typeof(input)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k
   WHERE k NOT IN ('secretRef','clientId','_controlAssertion'))
   OR NOT input ?& ARRAY['secretRef','clientId'] THEN
   RAISE EXCEPTION 'Closed publication input required' USING ERRCODE='42501'; END IF;
  IF control->>'kind' IS DISTINCT FROM 'interactive_session' THEN
   RAISE EXCEPTION 'Original human placement required' USING ERRCODE='42501'; END IF;
  original:=security.inspect_current_session();
  IF original IS NULL THEN
   RAISE EXCEPTION 'Fresh placement authority refused' USING ERRCODE='42501'; END IF;
  SELECT ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id
   INTO r FROM public.mcp_oauth_secret WHERE ref=input->>'secretRef' FOR UPDATE;
  IF r.ref IS NULL OR r.isolation_state<>'active' OR r.owner_user_id::text IS DISTINCT FROM original->>'principalId'
   OR r.organization_id::text IS DISTINCT FROM original->>'organizationId' OR r.team_id::text IS DISTINCT FROM original->>'teamId'
   OR (r.credential_audience<>'private' AND (r.credential_audience<>'mcp_team_client' OR r.credential_placement_id IS DISTINCT FROM target_id))
   OR NOT EXISTS(SELECT 1 FROM public.mcp_oauth_clients t WHERE t.id=target_id AND t.organization_id=r.organization_id
    AND t.team_id=r.team_id AND t.isolation_state='active' AND t.client_secret_ref=r.ref AND t.data_kind='TEAM_CLIENT' AND t.registration_metadata_safe) THEN
   RAISE EXCEPTION 'Exact approved placement refused' USING ERRCODE='42501'; END IF;
  UPDATE public.mcp_oauth_secret SET credential_audience='mcp_team_client',credential_placement_id=target_id WHERE ref=r.ref;
  RETURN jsonb_build_object('published',true);
 END $publish$;
 ALTER FUNCTION security.auth_publish_mcp_team_client_secret(jsonb) OWNER TO nessie_auth_broker_owner;
 REVOKE ALL ON FUNCTION security.auth_publish_mcp_team_client_secret(jsonb) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION security.auth_publish_mcp_team_client_secret(jsonb) TO nessie_auth_control;
CREATE FUNCTION security.auth_publish_hubspot_secret(input jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $publish$
 DECLARE control jsonb:=security.require_control(input,'auth_publish_hubspot_secret','nessie_auth_control');
  original jsonb; r record; target_id uuid:=(input->>'connectionId')::uuid;
 BEGIN
  IF jsonb_typeof(input)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k
   WHERE k NOT IN ('secretRef','connectionId','_controlAssertion'))
   OR NOT input ?& ARRAY['secretRef','connectionId'] THEN
   RAISE EXCEPTION 'Closed publication input required' USING ERRCODE='42501'; END IF;
  IF control->>'kind' IS DISTINCT FROM 'interactive_session' THEN
   RAISE EXCEPTION 'Original human placement required' USING ERRCODE='42501'; END IF;
  original:=security.inspect_current_session();
  IF original IS NULL OR COALESCE(control->>'uoaOrganizationRole',original->>'localOrganizationRole','') NOT IN ('owner','admin') THEN
   RAISE EXCEPTION 'Fresh placement authority refused' USING ERRCODE='42501'; END IF;
  SELECT ref,organization_id,team_id,isolation_state,owner_user_id,credential_audience,credential_placement_id
   INTO r FROM public.mcp_oauth_secret WHERE ref=input->>'secretRef' FOR UPDATE;
  IF r.ref IS NULL OR r.isolation_state<>'active' OR r.owner_user_id::text IS DISTINCT FROM original->>'principalId'
   OR r.organization_id::text IS DISTINCT FROM original->>'organizationId' OR r.team_id::text IS DISTINCT FROM original->>'teamId'
   OR (r.credential_audience<>'private' AND (r.credential_audience<>'hubspot' OR r.credential_placement_id IS DISTINCT FROM target_id))
   OR NOT EXISTS(SELECT 1 FROM public.hubspot_sync_connections t WHERE t.id=target_id AND t.organization_id=r.organization_id
    AND t.team_id=r.team_id AND t.isolation_state='active' AND t.connection_ref=r.ref) THEN
   RAISE EXCEPTION 'Exact approved placement refused' USING ERRCODE='42501'; END IF;
  UPDATE public.mcp_oauth_secret SET credential_audience='hubspot',credential_placement_id=target_id WHERE ref=r.ref;
  RETURN jsonb_build_object('published',true);
 END $publish$;
 ALTER FUNCTION security.auth_publish_hubspot_secret(jsonb) OWNER TO nessie_auth_broker_owner;
 REVOKE ALL ON FUNCTION security.auth_publish_hubspot_secret(jsonb) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION security.auth_publish_hubspot_secret(jsonb) TO nessie_auth_control;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('private_pa_lineage_visible','guard_content_owner') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('capture_mcp_private_owner','mcp_secret_visible','capture_mcp_secret_owner','mcp_api_key_catalog_valid','mcp_credential_reference_allowed','capture_mcp_credential_placement','capture_mcp_oauth_original','mcp_oauth_original_visible','auth_publish_mcp_api_key_secret','auth_publish_mcp_team_client_secret','auth_publish_hubspot_secret');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='reject_private_agent_binding' AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['mcp_catalog_entries','mcp_server_instances','mcp_server_credential_overrides','mcp_oauth_states','mcp_oauth_secret','mcp_oauth_clients','hubspot_sync_connections']);
