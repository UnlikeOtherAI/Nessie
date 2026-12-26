import { z } from 'zod'
import { GoalViewSchema } from './goals.js'
import { AgentCardDiagramSchema } from './agent-card-diagram.js'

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
    // The job and its agents may stay private even when the output is shared.
    audience: z.literal('team').optional(),
  }).optional(),
}).strict()
export type OutcomeJobScope = z.infer<typeof OutcomeJobScopeSchema>

/** Suggested effort for a job. Every figure is optional advice; none stops the work. */
export const OutcomeJobBudgetSchema = z.object({
  maxCostCents: z.number().int().nonnegative().optional(),
  currency: z.literal('USD'),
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
  coordinatorAgentId: Id.optional(),
  proposedCoordinatorKey: NonEmpty.optional(),
  specialistAgentId: Id.optional(),
  proposedAgentKey: NonEmpty.optional(),
  purpose: NonEmpty.max(1000),
  lifetime: z.enum(['borrowed', 'job_only']),
  routingProfileId: Id.optional(),
  routingProfileRevisionId: Id.optional(),
}).strict().refine(
  (member) => (member.specialistAgentId === undefined) !== (member.proposedAgentKey === undefined)
    && (member.coordinatorAgentId === undefined) !== (member.proposedCoordinatorKey === undefined),
  'Each member endpoint names an existing or proposed agent',
)
export type OutcomeJobMember = z.infer<typeof OutcomeJobMemberSchema>

export const OutcomeJobProposedAgentSchema = z.object({
  key: NonEmpty.max(80),
  name: NonEmpty.max(120),
  role: NonEmpty.max(240),
  instructions: NonEmpty.max(10000),
  routingProfileId: Id.optional(),
  routingProfileRevisionId: Id.optional(),
  toolIds: NonEmpty.array().max(64),
}).strict()
export type OutcomeJobProposedAgent = z.infer<typeof OutcomeJobProposedAgentSchema>

export const OutcomeJobSetupProposalSchema = z.object({
  scope: OutcomeJobScopeSchema,
  budget: OutcomeJobBudgetSchema.default({ currency: 'USD' }),
  estimate: OutcomeJobEstimateSchema.optional(),
  members: OutcomeJobMemberSchema.array().max(32),
  proposedAgents: OutcomeJobProposedAgentSchema.array().max(32),
  deliverables: NonEmpty.array().max(32),
  diagram: AgentCardDiagramSchema.optional(),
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
  resourceKind: z.enum(['connector_tool', 'executor', 'browser']),
  resourceId: NonEmpty,
  toolId: NonEmpty.optional(),
  grantOperationKey: NonEmpty.optional(),
  status: z.enum(['waiting', 'ready', 'resuming', 'resolved', 'cancelled']),
  setupHref: z.string().optional(),
  createdAt: z.string().datetime(),
  resolvedAt: z.string().datetime().optional(),
}).strict()
export type OutcomeJobAccessBlock = z.infer<typeof OutcomeJobAccessBlockSchema>

export const OutcomeJobArtifactSchema = z.object({
  id: Id,
  kind: z.enum(['document', 'attachment', 'task', 'external']),
  resourceId: NonEmpty,
  href: NonEmpty.optional(),
  summary: z.string().optional(),
  verifiedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
}).strict()
export type OutcomeJobArtifact = z.infer<typeof OutcomeJobArtifactSchema>

export const OutcomeJobProfileDetailSchema = z.object({
  profileId: Id,
  revisionId: Id,
  label: NonEmpty,
  guidance: z.string(),
  intendedUses: z.string(),
  limitations: z.string(),
  provider: NonEmpty,
  model: NonEmpty,
  costSource: z.string().optional(),
  costUnit: z.string().optional(),
  estimatedUnitCost: z.number().nonnegative().optional(),
  pricingCurrency: z.string().optional(),
  pricingAsOf: z.string().datetime().optional(),
}).strict()

export const OutcomeJobRecordSchema = z.object({
  id: Id,
  organizationId: Id,
  requesterUserId: Id,
  originThreadId: Id,
  rootRunId: Id.optional(),
  leadAgentId: Id,
  savedLeadAgentId: Id.optional(),
  savedAt: z.string().datetime().optional(),
  projectId: Id.optional(),
  taskId: Id.optional(),
  title: NonEmpty,
  outcome: NonEmpty,
  status: z.enum(['planning', 'awaiting_setup', 'working', 'needs_access', 'completed', 'stopped']),
  setup: OutcomeJobSetupRevisionSchema.optional(),
  accessBlocks: OutcomeJobAccessBlockSchema.array(),
  artifacts: OutcomeJobArtifactSchema.array(),
  profileDetails: OutcomeJobProfileDetailSchema.array(),
  teamHref: NonEmpty.optional(),
  goal: GoalViewSchema.optional(),
  canFinish: z.boolean(),
  canSaveTeam: z.boolean(),
  canStop: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export type OutcomeJobRecord = z.infer<typeof OutcomeJobRecordSchema>

/** Customer projection: internal planning rates and token targets stay private. */
export const CustomerOutcomeJobRecordSchema = OutcomeJobRecordSchema.extend({
  setup: OutcomeJobSetupRevisionSchema.extend({
    proposal: OutcomeJobSetupProposalSchema.omit({ budget: true, estimate: true }),
  }).optional(),
  profileDetails: OutcomeJobProfileDetailSchema.omit({ costSource: true, costUnit: true,
    estimatedUnitCost: true, pricingCurrency: true, pricingAsOf: true }).array(),
})
export type CustomerOutcomeJobRecord = z.infer<typeof CustomerOutcomeJobRecordSchema>

export const customerOutcomeJobRecord = (record: OutcomeJobRecord): CustomerOutcomeJobRecord => {
  const setup = record.setup ? (() => {
    const proposal = { ...record.setup.proposal }
    delete (proposal as Partial<typeof proposal>).budget
    delete proposal.estimate
    return { ...record.setup, proposal }
  })() : undefined
  const profileDetails = record.profileDetails.map((profile) => {
    const safe = { ...profile }
    delete safe.costSource
    delete safe.costUnit
    delete safe.estimatedUnitCost
    delete safe.pricingCurrency
    delete safe.pricingAsOf
    return safe
  })
  return CustomerOutcomeJobRecordSchema.parse({ ...record, setup, profileDetails })
}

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
