import type { CompanyContentTable } from './company-content-inventory.js'

export const AUTOMATION_CONTENT_TABLES: readonly CompanyContentTable[] = [
  {
    model: 'OutcomeJob', table: 'outcome_jobs',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'OutcomeJobSetupRevision', table: 'outcome_job_setup_revisions',
    path: [
      { column: 'outcome_job_id', target: 'outcome_jobs' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'OutcomeJobArtifact', table: 'outcome_job_artifacts',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Run', table: 'runs',
    path: [
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunContextEvidence', table: 'run_context_evidence',
    path: [
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: ['payload'],
  },
  {
    model: 'RunCheckpoint', table: 'run_checkpoints',
    path: [
      { column: 'organization_id' },
    ],
    binary: ['crash_state_archive'],
  },
  {
    model: 'RunToolEffect', table: 'run_tool_effects',
    path: [
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunDocumentSession', table: 'run_document_sessions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunDocumentChunk', table: 'run_document_chunks',
    path: [
      { column: 'session_id', target: 'run_document_sessions' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunThinkingChunk', table: 'run_thinking_chunks',
    path: [
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunSteeringInput', table: 'run_steering_inputs',
    path: [
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunThreadPendingMessage', table: 'run_thread_pending_messages',
    path: [
      { column: 'agent_id', target: 'agents' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentTrigger', table: 'agent_triggers',
    path: [],
    binary: [],
    ownerExpression:
      "COALESCE((SELECT organization_id FROM agents WHERE id = c.agent_id),"
      + " (SELECT organization_id FROM workflow_installations WHERE id = c.workflow_installation_id))",
  },
  {
    model: 'AgentTriggerDelivery', table: 'agent_trigger_deliveries',
    path: [
      { column: 'trigger_id', target: 'agent_triggers' },
    ],
    binary: [],
    ownerExpression:
      "COALESCE((SELECT organization_id FROM agents WHERE id = p0.agent_id),"
      + " (SELECT organization_id FROM workflow_installations WHERE id = p0.workflow_installation_id))",
  },
  {
    model: 'AgentTicketWork', table: 'agent_ticket_work',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentReminder', table: 'agent_reminders',
    path: [
      { column: 'agent_id', target: 'agents' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Plan', table: 'plans',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentTodoTemplate', table: 'agent_todo_templates',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentTodo', table: 'agent_todos',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentTodoStep', table: 'agent_todo_steps',
    path: [
      { column: 'todo_id', target: 'agent_todos' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'PlanStep', table: 'plan_steps',
    path: [
      { column: 'plan_id', target: 'plans' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'WorkflowTemplate', table: 'workflow_templates',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'WorkflowInstallation', table: 'workflow_installations',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'WorkflowStateEntry', table: 'workflow_state_entries',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'WorkflowRun', table: 'workflow_runs',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'WorkflowStepRun', table: 'workflow_step_runs',
    path: [
      { column: 'workflow_run_id', target: 'workflow_runs' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ToolCall', table: 'tool_calls',
    path: [
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ExecutorCommand', table: 'executor_commands',
    path: [
      { column: 'tool_call_id', target: 'tool_calls' },
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'LocalInferenceAttempt', table: 'local_inference_attempts',
    path: [
      { column: 'organization_id' },
    ],
    binary: ['encrypted_request', 'encrypted_result'],
  },
  {
    model: 'AgentContextPolicyRevision', table: 'agent_context_policy_revisions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ContextPolicyExperiment', table: 'context_policy_experiments',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'RunWorkerContext', table: 'run_worker_contexts',
    path: [
      { column: 'run_id', target: 'runs' },
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: ['crash_archive'],
  },
]

