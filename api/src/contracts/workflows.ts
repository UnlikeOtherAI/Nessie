import {
  AgentIdSchema, ChannelIdSchema, OrganizationIdSchema, RunIdSchema, WorkflowStepBranchSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { NonEmptyStringSchema, TimestampSchema } from './shared.js'

export const WorkflowInstallationStatusSchema = z.enum([
  'draft',
  'active',
  'paused',
  'disabled',
])
export type WorkflowInstallationStatus = z.infer<typeof WorkflowInstallationStatusSchema>

export const WorkflowRunStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
])
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>

export const WorkflowStepRunStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'skipped',
  'blocked',
])
export type WorkflowStepRunStatus = z.infer<typeof WorkflowStepRunStatusSchema>

export const WorkflowStepDefinitionSchema = z.object({
  // The classifier outcome this step runs on. A step whose classifier chose
  // another outcome, or never ran, is marked `skipped` and the run continues.
  branch: WorkflowStepBranchSchema.optional(),
  id: NonEmptyStringSchema,
  input: z.record(z.unknown()).optional(),
  title: z.string().optional(),
  type: NonEmptyStringSchema,
  // W16: step-level predicate. Falsy marks the step `skipped`; the run
  // continues. Compiled at save time, evaluated off the event loop at run time.
  when: z.string().optional(),
})
export type WorkflowStepDefinition = z.infer<typeof WorkflowStepDefinitionSchema>

export const WorkflowGraphSchema = z.object({
  steps: z.array(WorkflowStepDefinitionSchema).min(1),
})
export type WorkflowGraph = z.infer<typeof WorkflowGraphSchema>

export const WorkflowTemplateRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: OrganizationIdSchema,
  name: NonEmptyStringSchema,
  description: z.string().nullish(),
  version: z.number().int().positive(),
  graph: WorkflowGraphSchema,
  triggers: z.unknown(),
  variableSchema: z.unknown(),
  bindingSchema: z.unknown(),
  requiredEnvironmentTemplateIds: z.array(z.string().uuid()),
  createdByActorType: NonEmptyStringSchema,
  createdByActorId: NonEmptyStringSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  /**
   * How many installations this template has, counted in the database.
   *
   * The workflows list needs a per-template count beside each row. It used to
   * get one by fetching the organisation's whole installation set and grouping
   * it in the browser, which was already the wrong shape and became wrong in
   * fact when list endpoints moved to a 25-row page: the counts then described
   * one page rather than the template.
   *
   * Present only on the list read, which is the only caller that needs it —
   * `undefined` means "not reported here", never "zero".
   */
  installationSummary: z
    .object({
      active: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    })
    .optional(),
})
export type WorkflowTemplateRecord = z.infer<typeof WorkflowTemplateRecordSchema>

// §5 stepSamples: provenance + redacted per-step output from the last
// successful designer test run. Served only behind the owner-gated samples
// route; never embedded in the generic template record.
export const WorkflowStepSamplesRecordSchema = z.object({
  templateVersion: z.number().int().positive(),
  workflowInstallationId: z.string().uuid(),
  workflowRunId: z.string().uuid(),
  capturedAt: TimestampSchema,
  steps: z.record(z.unknown()),
})
export type WorkflowStepSamplesRecord = z.infer<typeof WorkflowStepSamplesRecordSchema>

export const RecordWorkflowStepSamplesBodySchema = z.object({
  workflowInstallationId: z.string().uuid(),
  workflowRunId: z.string().uuid(),
  stepOutputs: z.record(z.unknown()),
})

export const RecordWorkflowStepSamplesResultSchema = z.object({
  result: z.enum(['recorded', 'quota_exceeded']),
})

export const CreateWorkflowTemplateBodySchema = z.object({
  name: NonEmptyStringSchema,
  description: z.string().optional(),
  graph: WorkflowGraphSchema,
  triggers: z.unknown().optional(),
  variableSchema: z.unknown().optional(),
  bindingSchema: z.unknown().optional(),
  requiredEnvironmentTemplateIds: z.array(z.string().uuid()).optional(),
})

export const UpdateWorkflowTemplateBodySchema = CreateWorkflowTemplateBodySchema

// W26: { limit, onOverlap } — parseWorkflowConcurrency in team-admin
// supplies the defaults at enforcement time, so an empty object is valid.
export const WorkflowConcurrencySchema = z
  .object({
    limit: z.number().int().min(1).max(100).optional(),
    onOverlap: z.enum(['skip', 'queue', 'parallel']).optional(),
  })
  .default({})

export const WorkflowInstallationRecordSchema = z.object({
  id: z.string().uuid(),
  workflowTemplateId: z.string().uuid(),
  workflowTemplateVersion: z.number().int().positive(),
  organizationId: OrganizationIdSchema,
  projectId: z.string().uuid().nullish(),
  teamId: z.string().uuid().nullish(),
  channelId: ChannelIdSchema.nullish(),
  status: WorkflowInstallationStatusSchema,
  active: z.boolean(),
  resolvedBindings: z.record(z.unknown()).default({}),
  config: z.record(z.unknown()).default({}),
  // W26: overlap policy, defaulting to { limit: 1, onOverlap: 'skip' }.
  concurrency: WorkflowConcurrencySchema,
  createdByActorType: NonEmptyStringSchema,
  createdByActorId: NonEmptyStringSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type WorkflowInstallationRecord = z.infer<typeof WorkflowInstallationRecordSchema>

export const InstallWorkflowTemplateBodySchema = z.object({
  channelId: ChannelIdSchema.optional(),
  active: z.boolean().optional(),
  status: WorkflowInstallationStatusSchema.optional(),
  resolvedBindings: z.record(z.unknown()).optional(),
  config: z.record(z.unknown()).optional(),
  concurrency: WorkflowConcurrencySchema.optional(),
})

// W8: the pause/resume/disable path. Same lifecycle fields as install;
// contradictory active/status combinations are rejected by the service.
export const UpdateWorkflowInstallationBodySchema = z.object({
  channelId: ChannelIdSchema.optional(),
  active: z.boolean().optional(),
  status: WorkflowInstallationStatusSchema.optional(),
  resolvedBindings: z.record(z.unknown()).optional(),
  config: z.record(z.unknown()).optional(),
  concurrency: WorkflowConcurrencySchema.optional(),
})

// W24: cursor pagination for the workflow list endpoints. `channelId` is the
// channel Automations tab's explicit filter (W20); `status` is the failed-runs
// triage filter (W29).
export const WorkflowListQuerySchema = z.object({
  channelId: z.string().uuid().optional(),
  // An opaque keyset cursor (`decodeKeysetCursor`/`buildPage`, @nessie/schemas)
  // rather than a raw row id — never parsed or constructed by a client.
  cursor: z.string().optional(),
  direction: z.enum(['forward', 'backward']).optional(),
  limit: z.coerce.number().int().positive().optional(),
  status: WorkflowRunStatusSchema.optional(),
  /**
   * Narrows installations to one template.
   *
   * Added because the workflows list shows an installation count per template
   * and had no way to ask for one template's installations: it fetched the
   * organisation's entire set and grouped in the browser. That was survivable
   * while the endpoint returned up to 200 rows and became wrong when it moved
   * to the shared 25-row page — the counts silently described only the first
   * page. Scoping the question server-side is the fix; grouping a page of
   * rows the client happens to hold never was one.
   */
  workflowTemplateId: z.string().uuid().optional(),
})

export const WorkflowRunListQuerySchema = WorkflowListQuerySchema.extend({
  countOnly: z.enum(['true', 'false']).optional(),
})

export const WorkflowRunRecordSchema = z.object({
  privateManualStart: z.boolean().optional(),
  id: z.string().uuid(),
  installationId: z.string().uuid(),
  organizationId: OrganizationIdSchema,
  triggerId: z.string().uuid().nullish(),
  triggerDeliveryId: z.string().uuid().nullish(),
  // W25: where the run was asked for (conversation origin + reply target).
  originChannelId: z.string().uuid().nullish(),
  originMessageId: z.string().uuid().nullish(),
  originThreadId: z.string().uuid().nullish(),
  replyRootMessageId: z.string().uuid().nullish(),
  parentRunId: RunIdSchema.nullish(),
  retriedFromWorkflowRunId: z.string().uuid().nullish(),
  planId: z.string().uuid().nullish(),
  planStepId: z.string().uuid().nullish(),
  status: WorkflowRunStatusSchema,
  input: z.unknown(),
  output: z.unknown(),
  summary: z.string().nullish(),
  errorMessage: z.string().nullish(),
  startedByActorType: NonEmptyStringSchema,
  startedByActorId: NonEmptyStringSchema,
  startedAt: TimestampSchema.nullish(),
  finishedAt: TimestampSchema.nullish(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type WorkflowRunRecord = z.infer<typeof WorkflowRunRecordSchema>

export const WorkflowStepRunRecordSchema = z.object({
  id: z.string().uuid(),
  workflowRunId: z.string().uuid(),
  stepKey: NonEmptyStringSchema,
  stepType: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  sequence: z.number().int().nonnegative(),
  status: WorkflowStepRunStatusSchema,
  input: z.unknown(),
  output: z.unknown(),
  errorMessage: z.string().nullish(),
  assignedAgentId: AgentIdSchema.nullish(),
  agentRunId: RunIdSchema.nullish(),
  taskId: z.string().uuid().nullish(),
  environmentInstanceId: z.string().uuid().nullish(),
  startedAt: TimestampSchema.nullish(),
  finishedAt: TimestampSchema.nullish(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type WorkflowStepRunRecord = z.infer<typeof WorkflowStepRunRecordSchema>

export const WorkflowStateEntryRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: OrganizationIdSchema,
  workflowInstallationId: z.string().uuid(),
  workflowRunId: z.string().uuid().nullish(),
  workflowStepRunId: z.string().uuid().nullish(),
  key: NonEmptyStringSchema,
  value: z.unknown(),
  valueHash: NonEmptyStringSchema,
  version: z.number().int().positive(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type WorkflowStateEntryRecord = z.infer<typeof WorkflowStateEntryRecordSchema>

export const CreateWorkflowRunBodySchema = z.object({
  input: z.record(z.unknown()).optional(),
  originChannelId: z.string().uuid().optional(),
  originMessageId: z.string().uuid().optional(),
  originThreadId: z.string().uuid().optional(),
  replyRootMessageId: z.string().uuid().optional(),
  triggerId: z.string().uuid().optional(),
  triggerDeliveryId: z.string().uuid().optional(),
  parentRunId: RunIdSchema.optional(),
  planId: z.string().uuid().optional(),
  planStepId: z.string().uuid().optional(),
  // A designer test run: the workflow as saved now instead of the installed
  // graph. Workflow admins only; the installation keeps its pin.
  useSavedGraph: z.boolean().optional(),
})

export const CancelWorkflowRunBodySchema = z.object({
  reason: z.string().min(1).optional(),
})

export const RetryWorkflowRunBodySchema = z.object({
  reason: z.string().min(1).optional(),
})

export const SkipWorkflowStepRunBodySchema = z.object({
  reason: z.string().min(1).optional(),
})

export const BlockWorkflowStepRunBodySchema = z.object({
  reason: z.string().min(1).optional(),
})

export const UnblockWorkflowStepRunBodySchema = z.object({
  reason: z.string().min(1).optional(),
})
export { WorkflowGraphV2Schema, WorkflowTicketPlanSchema, workflowCommands } from '@nessie/schemas'
