import { z } from 'zod'
import { RunExecuteJobPayloadSchema } from './jobs.js'

export const GoalOwnerSchema = z.object({
  kind: z.enum(['outcome_job', 'ticket_work']), id: z.string().uuid(),
}).strict()
export type GoalOwner = z.infer<typeof GoalOwnerSchema>
export const GoalCriterionSchema = z.object({
  id: z.string().min(1).max(100), requirement: z.string().min(1).max(4000),
  required: z.boolean().default(true),
}).strict()
export const GoalLimitsSchema = z.object({
  maxTokens: z.number().int().positive().max(10000000).optional(),
  maxCalls: z.number().int().positive().max(10000).optional(),
  maxToolCalls: z.number().int().positive().max(100000).optional(),
  maxActiveMs: z.number().int().positive().max(86400000).optional(),
  maxWallMs: z.number().int().positive().max(30 * 86400000).optional(),
}).strict()
export type GoalLimits = z.infer<typeof GoalLimitsSchema>
export const GoalSpecSchema = z.object({
  schemaVersion: z.literal(1), objective: z.string().min(1).max(16000),
  criteria: GoalCriterionSchema.array().min(1).max(64),
}).strict().refine((spec) => new Set(spec.criteria.map((c) => c.id)).size === spec.criteria.length,
  'Criterion identifiers must be unique')
export type GoalSpec = z.infer<typeof GoalSpecSchema>
export const GoalSourceSchema = z.object({
  sourceRunId: z.string().uuid(), sourceMessageId: z.string().uuid(),
  sourceTaskId: z.string().uuid().optional(), sourceTaskRevision: z.string().optional(),
  basis: z.array(z.object({ scopeType: z.string(), scopeId: z.string() }).strict()),
  privateSources: z.array(z.object({ sourceAuthorUserId: z.string().uuid().nullable(),
    sourceChannelId: z.string().uuid() }).strict()),
}).strict()
export const GoalRevisionSchema = z.object({
  revision: z.number().int().positive(), spec: GoalSpecSchema,
  bytes: z.string().min(1), sha256: z.string().length(64), sourceLineage: GoalSourceSchema,
  authorizedByUserId: z.string().uuid(), admittedAt: z.string().datetime(),
}).strict()
export const GoalEvidenceSchema = z.object({
  criterionId: z.string().min(1), result: z.enum(['satisfied', 'unsatisfied']),
  evidence: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('answer'), messageId: z.string().uuid() }).strict(),
    z.object({ kind: z.literal('artifact'), artifactId: z.string().uuid() }).strict(),
    z.object({ kind: z.literal('receipt'), runId: z.string().uuid(), toolCallId: z.string().uuid() }).strict(),
  ]),
}).strict()
export const GoalSuspensionSchema = z.object({
  reason: z.enum(['user_pause', 'blocked', 'budget', 'helper', 'question', 'approval', 'access', 'no_progress']),
  detail: z.string().min(1).max(2000), dependencyId: z.string().optional(),
}).strict()
export const GoalMetadataSchema = z.object({
  revisions: GoalRevisionSchema.array().min(1), suspension: GoalSuspensionSchema.nullable(),
  pausedAt: z.string().datetime().nullable(), cursor: z.number().int().nonnegative(),
  noProgressTurns: z.number().int().nonnegative(), settledRunIds: z.string().uuid().array(),
  admissionPayload: RunExecuteJobPayloadSchema.optional(),
  evidence: GoalEvidenceSchema.array(), budgetRootRunId: z.string().uuid(),
}).strict()
export type GoalMetadata = z.infer<typeof GoalMetadataSchema>
export const GoalViewSchema = z.object({
  owner: GoalOwnerSchema, revision: z.number().int().positive(), objective: z.string(),
  criteria: GoalCriterionSchema.array(),
  state: z.enum(['active', 'waiting', 'paused', 'blocked', 'budget_limited', 'complete', 'cancelled']),
  blocker: z.string().nullable(), canPause: z.boolean(), canResume: z.boolean(), canStop: z.boolean(),
}).strict()
export type GoalView = z.infer<typeof GoalViewSchema>
export const CreateGoalSchema = z.object({
  spec: GoalSpecSchema, sourceRunId: z.string().uuid(),
  limits: GoalLimitsSchema.optional(), replaceOwnerId: z.string().uuid().optional(),
}).strict()
export const UpdateGoalSchema = z.object({
  revision: z.number().int().positive(), action: z.enum(['pause', 'resume', 'stop', 'amend', 'complete',
    'blocked', 'waiting']),
  spec: GoalSpecSchema.optional(), sourceRunId: z.string().uuid().optional(),
  evidence: GoalEvidenceSchema.array().optional(), suspension: GoalSuspensionSchema.optional(),
}).strict()
