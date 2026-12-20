import type { ArrivalWatchState } from '@nessie/schemas'

export type AgentTriggerRecord = {
  privateManualStart?: boolean | undefined
  repositoryFeedbackOnly?: true | undefined
  scopeProjectId?: string
  id: string
  agentId?: string
  agentName?: string
  workflowInstallationId?: string
  // `ticket_changed` and `document_changed` are agent-only: a client offers
  // them for an agent target and never for a workflow.
  type: 'manual' | 'scheduled' | 'webhook' | 'event' | 'interval' | 'ticket_changed' | 'document_changed'
  status: 'active' | 'paused' | 'error' | 'needs_reauthorization'
  /**
   * Whose it is: `private` is its owner's alone and runs with their access;
   * `team` is read by everybody who can use its agent and runs with the
   * agent's own. The server always answers it; a row cached before it existed
   * has none and reads as `team`.
   */
  visibility?: 'private' | 'team'
  enabled: boolean
  name?: string
  description?: string
  config: Record<string, unknown>
  healthReason?: string
  healthDetail?: string
  scheduledFailures?: {
    count: number
    paused: boolean
    lastError: 'agent_run_failed' | 'workflow_run_failed' | 'delivery_failed' | null
  }
  webhookApiKey?: string
  hasWebhookApiKey?: boolean
  hasWebhookSigningSecret?: boolean
  targetChannelId?: string
  targetThreadId?: string
  lastFiredAt?: string
  nextRunAt?: string
  /**
   * A one-off schedule whose single occurrence is spent. The server decides
   * it; present only when true, and it outranks `status` wherever a trigger's
   * state is shown or acted on.
   */
  done?: boolean
  /**
   * An arrival watch's state (docs/standards/arrival-watches.md), derived by
   * the server like `done`. Present only on a watch. `arrived` and `ended`
   * outrank `status`; a paused or failing watch still reads as `watching`, and
   * its `status` says why it is not.
   */
  watchState?: ArrivalWatchState
  retiredAt?: string
  createdAt: string
  updatedAt: string
}

/**
 * What a trigger is doing right now, read separately from the trigger record.
 *
 * `running` is a list, not a flag: a trigger fires by writing a delivery and a
 * delivery carries at most one run, so two simultaneous executions are two
 * entries with two delivery ids. A client renders the count it is given.
 */
export type AgentTriggerRun = {
  runId: string
  deliveryId: string | null
  startedAt: string | null
  status: 'pending' | 'running' | 'waiting_approval' | 'waiting_input' | 'completed' | 'failed' | 'cancelled'
}

export type AgentTriggerActivityRecord = {
  triggerId: string
  running: AgentTriggerRun[]
  /** How the most recent *finished* run ended — what turns a row green. */
  lastOutcome: 'completed' | 'failed' | 'cancelled' | null
  lastFinishedAt: string | null
}

export type WorkflowRunStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type WorkflowStepRunStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'blocked'

export type WorkflowTemplateRecord = {
  id: string
  organizationId: string
  name: string
  description?: string | null
  version: number
  graph: {
    steps: Array<{
      /** The classifier outcome this step runs on; absent on the main path. */
      branch?: { outcome: string; step: string }
      id: string
      input?: Record<string, unknown>
      title?: string
      type: string
      when?: string
    }>
  }
  triggers: unknown
  variableSchema: unknown
  bindingSchema: unknown
  requiredEnvironmentTemplateIds: string[]
  /**
   * Server-counted installation totals, present on the list read only.
   * `undefined` means the endpoint did not report them — never "zero".
   */
  installationSummary?: {
    active: number
    total: number
  }
  createdByActorType: string
  createdByActorId: string
  createdAt: string
  updatedAt: string
}

export type WorkflowInstallationRecord = {
  id: string
  workflowTemplateId: string
  workflowTemplateVersion: number
  organizationId: string
  channelId?: string | null
  projectId?: string | null
  teamId?: string | null
  status: 'active' | 'paused' | 'draft' | 'disabled'
  active: boolean
  resolvedBindings: Record<string, unknown>
  config: Record<string, unknown>
  createdByActorType: string
  createdByActorId: string
  createdAt: string
  updatedAt: string
}

export type WorkflowRunRecord = {
  privateManualStart?: boolean | undefined
  id: string
  installationId: string
  organizationId: string
  triggerId?: string | null
  retriedFromWorkflowRunId?: string | null
  originChannelId?: string | null
  originMessageId?: string | null
  originThreadId?: string | null
  replyRootMessageId?: string | null
  status: WorkflowRunStatus
  input: unknown
  output: unknown
  summary?: string | null
  errorMessage?: string | null
  startedByActorType: string
  startedByActorId: string
  startedAt?: string | null
  finishedAt?: string | null
  createdAt: string
  updatedAt: string
}

export type WorkflowStepRunRecord = {
  id: string
  workflowRunId: string
  stepKey: string
  stepType: string
  title: string
  sequence: number
  status: WorkflowStepRunStatus
  input: unknown
  output: unknown
  errorMessage?: string | null
  assignedAgentId?: string | null
  agentRunId?: string | null
  taskId?: string | null
  environmentInstanceId?: string | null
  startedAt?: string | null
  finishedAt?: string | null
  createdAt: string
  updatedAt: string
}

export type WorkflowRunDetail = {
  run: WorkflowRunRecord
  steps: WorkflowStepRunRecord[]
}

export type WorkflowStepSamplesRecord = {
  templateVersion: number
  workflowInstallationId: string
  workflowRunId: string
  capturedAt: string
  steps: Record<string, unknown>
}

export type AgentTriggerDeliveryRecord = {
  id: string
  triggerId: string
  dedupeKey?: string
  status: 'pending' | 'delivered' | 'failed' | 'skipped'
  source?: string
  payload: unknown
  errorMessage?: string
  runId?: string
  runStatus?: string
  deliveredAt?: string
  createdAt: string
}
