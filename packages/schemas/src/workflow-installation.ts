import { z } from 'zod'
import { ChannelIdSchema, OrganizationIdSchema } from './ids.js'
import { NonEmptyStringSchema, TimestampSchema } from './schema-primitives.js'
import { WorkflowRunSummarySchema } from './workflow-run.js'

export const WorkflowInstallationStatusSchema = z.enum(['draft', 'active', 'paused', 'disabled'])
export type WorkflowInstallationStatus = z.infer<typeof WorkflowInstallationStatusSchema>

/** Exact owning-detail lookup; identifiers narrow the admitted list, never grant access. */
export const WorkflowInstallationSelectorSchema = z.object({
  installationId: z.string().uuid(),
  workflowTemplateId: z.string().uuid(),
})
export type WorkflowInstallationSelector = z.infer<typeof WorkflowInstallationSelectorSchema>

// Enforcement supplies limit/onOverlap defaults; an empty object remains valid.
export const WorkflowConcurrencySchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  onOverlap: z.enum(['skip', 'queue', 'parallel']).optional(),
}).default({})

export const WorkflowInstallationRecordSchema = z.object({
  id: z.string().uuid(),
  workflowTemplateId: z.string().uuid(),
  /** Current name from the entitled installation's owning template, never a stored copy. */
  workflowTemplateName: z.string().optional(),
  /** Absent: not projected/older server. Null: projected and this installation has never run. */
  latestRun: WorkflowRunSummarySchema.nullable().optional(),
  workflowTemplateVersion: z.number().int().positive(),
  organizationId: OrganizationIdSchema,
  projectId: z.string().uuid().nullish(),
  teamId: z.string().uuid().nullish(),
  channelId: ChannelIdSchema.nullish(),
  status: WorkflowInstallationStatusSchema,
  active: z.boolean(),
  resolvedBindings: z.record(z.unknown()).default({}),
  config: z.record(z.unknown()).default({}),
  concurrency: WorkflowConcurrencySchema,
  createdByActorType: NonEmptyStringSchema,
  createdByActorId: NonEmptyStringSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})

export type WorkflowInstallationRecord = z.infer<typeof WorkflowInstallationRecordSchema>
/** JSON callers use plain identifiers and may receive older records without defaulted fields. */
export type WorkflowInstallationWireRecord = z.input<typeof WorkflowInstallationRecordSchema>
