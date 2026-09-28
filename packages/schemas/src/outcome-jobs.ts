import { z } from 'zod'

const Id = z.string().uuid()
const NonEmpty = z.string().trim().min(1)

export const OutcomeJobScopeSchema = z.object({
  resourceRefs: NonEmpty.array().max(64),
  allowedActions: NonEmpty.array().max(64),
  audience: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('private') }),
    z.object({ kind: z.literal('project'), projectId: Id }),
  ]),
  destination: z.object({
    kind: z.enum(['thread', 'project', 'external']),
    ref: NonEmpty,
  }).optional(),
}).strict()
export type OutcomeJobScope = z.infer<typeof OutcomeJobScopeSchema>

export const OutcomeJobBudgetSchema = z.object({
  maxCostCents: z.number().int().positive(),
  maxTokens: z.number().int().positive().optional(),
  maxToolCalls: z.number().int().positive().optional(),
}).strict()
export type OutcomeJobBudget = z.infer<typeof OutcomeJobBudgetSchema>

export const OutcomeJobEstimateSchema = z.object({
  amountCents: z.number().int().nonnegative(),
  currency: NonEmpty,
  unit: NonEmpty,
  source: NonEmpty,
  asOf: z.string().datetime(),
}).strict()
export type OutcomeJobEstimate = z.infer<typeof OutcomeJobEstimateSchema>

export const OutcomeJobMemberSchema = z.object({
  coordinatorAgentId: Id,
  specialistAgentId: Id,
  purpose: NonEmpty.max(1000),
  lifetime: z.enum(['borrowed', 'job_only']),
  routingProfileId: Id.optional(),
  routingProfileRevisionId: Id.optional(),
}).strict()
export type OutcomeJobMember = z.infer<typeof OutcomeJobMemberSchema>

export const OutcomeJobSetupProposalSchema = z.object({
  scope: OutcomeJobScopeSchema,
  budget: OutcomeJobBudgetSchema,
  estimate: OutcomeJobEstimateSchema.optional(),
  members: OutcomeJobMemberSchema.array().max(32),
  deliverables: NonEmpty.array().max(32),
}).strict()
export type OutcomeJobSetupProposal = z.infer<typeof OutcomeJobSetupProposalSchema>

export const OutcomeJobSetupRevisionSchema = z.object({
  id: Id,
  revision: z.number().int().positive(),
  status: z.enum(['proposed', 'approved']),
  proposal: OutcomeJobSetupProposalSchema,
  approvedByUserId: Id.optional(),
  approvedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
}).strict()
export type OutcomeJobSetupRevision = z.infer<typeof OutcomeJobSetupRevisionSchema>

export const OutcomeJobAccessBlockSchema = z.object({
  id: Id,
  agentId: Id,
  runId: Id.optional(),
  delegationId: Id.optional(),
  operation: NonEmpty,
  resourceRef: NonEmpty,
  status: z.enum(['waiting', 'ready', 'resuming', 'resolved', 'cancelled']),
  setupHref: z.string().optional(),
  createdAt: z.string().datetime(),
  resolvedAt: z.string().datetime().optional(),
}).strict()
export type OutcomeJobAccessBlock = z.infer<typeof OutcomeJobAccessBlockSchema>

export const OutcomeJobArtifactSchema = z.object({
  id: Id,
  kind: NonEmpty,
  resourceId: NonEmpty,
  href: NonEmpty,
  summary: z.string().optional(),
  verifiedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
}).strict()
export type OutcomeJobArtifact = z.infer<typeof OutcomeJobArtifactSchema>

export const OutcomeJobRecordSchema = z.object({
  id: Id,
  organizationId: Id,
  requesterUserId: Id,
  originThreadId: Id,
  rootRunId: Id.optional(),
  leadAgentId: Id,
  projectId: Id.optional(),
  taskId: Id.optional(),
  title: NonEmpty,
  outcome: NonEmpty,
  status: z.enum(['planning', 'awaiting_setup', 'working', 'needs_access', 'completed', 'stopped']),
  setup: OutcomeJobSetupRevisionSchema.optional(),
  accessBlocks: OutcomeJobAccessBlockSchema.array(),
  artifacts: OutcomeJobArtifactSchema.array(),
  canFinish: z.boolean(),
  canSaveTeam: z.boolean(),
  canStop: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export type OutcomeJobRecord = z.infer<typeof OutcomeJobRecordSchema>

export const CreateOutcomeJobBodySchema = z.object({
  rootRunId: Id.optional(),
  originThreadId: Id,
  leadAgentId: Id,
  projectId: Id.optional(),
  taskId: Id.optional(),
  title: NonEmpty.max(240),
  outcome: NonEmpty.max(10000),
}).strict()
export type CreateOutcomeJobBody = z.infer<typeof CreateOutcomeJobBodySchema>

export const ApproveOutcomeJobSetupBodySchema = z.object({
  revisionId: Id,
  responseMessageId: Id.optional(),
}).strict()
export type ApproveOutcomeJobSetupBody = z.infer<typeof ApproveOutcomeJobSetupBodySchema>
