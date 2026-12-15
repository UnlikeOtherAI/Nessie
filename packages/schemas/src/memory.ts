import { z } from 'zod'

import {
  AgentIdSchema,
  ChannelIdSchema,
  OrganizationIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  TaskIdSchema,
  TeamIdSchema,
  ThoughtIdSchema,
  ThreadIdSchema,
  UserIdSchema,
} from '@nessie/executor-protocol/ids'
import { UoaSessionIdentitySchema } from '@nessie/executor-protocol/access-context'
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives'

// ─── Phase 2: Channel Visibility ───────────────────────────────────────────

export const ChannelVisibilitySchema = z.enum(['public', 'protected', 'private'])
export type ChannelVisibility = z.infer<typeof ChannelVisibilitySchema>

// ─── Memory Schemas ─────────────────────────────────────────────────────────

export const ThoughtVisibilitySchema = z.enum([
  'private',
  'channel',
  'team',
  'project',
  'organization',
])
export type ThoughtVisibility = z.infer<typeof ThoughtVisibilitySchema>

export const ThoughtAudienceTypeSchema = z.enum([
  'user',
  'channel',
  'team',
  'project',
  'organization',
])
export type ThoughtAudienceType = z.infer<typeof ThoughtAudienceTypeSchema>

export const SensitivityTierSchema = z.enum(['normal', 'sensitive', 'restricted'])
export type SensitivityTier = z.infer<typeof SensitivityTierSchema>

export const ReasoningTypeSchema = z.enum([
  'decision',
  'evaluation',
  'constraint',
  'pattern',
  'correction',
  'validation',
])
export type ReasoningType = z.infer<typeof ReasoningTypeSchema>

export const OutcomeStatusSchema = z.enum([
  'pending',
  'successful',
  'partially',
  'failed',
  'superseded',
])
export type OutcomeStatus = z.infer<typeof OutcomeStatusSchema>

export const ThoughtLinkRelationSchema = z.enum([
  'supersedes',
  'derived_from',
  'contradicts',
  'supports',
  'relates_to',
])
export type ThoughtLinkRelation = z.infer<typeof ThoughtLinkRelationSchema>
export const ThoughtSearchModeSchema = z.enum(['semantic', 'lexical', 'hybrid'])
export type ThoughtSearchMode = z.infer<typeof ThoughtSearchModeSchema>
export const ThoughtRecallUserSignalSchema = z.enum([
  'helpful',
  'irrelevant',
  'harmful',
])
export type ThoughtRecallUserSignal = z.infer<typeof ThoughtRecallUserSignalSchema>

export const CaptureThoughtBodySchema = z.object({
  content: z.string().min(1).max(50000),
  audienceType: ThoughtAudienceTypeSchema.optional(),
  visibility: ThoughtVisibilitySchema.optional(),
  sensitivityTier: SensitivityTierSchema.optional(),
  importance: z.number().min(0).max(1).optional(),
  projectId: ProjectIdSchema.optional(),
  teamId: TeamIdSchema.optional(),
  channelId: ChannelIdSchema.optional(),
  threadId: ThreadIdSchema.optional(),
})
export type CaptureThoughtBody = z.infer<typeof CaptureThoughtBodySchema>

export const SearchThoughtsBodySchema = z.object({
  query: z.string().min(1).max(2000),
  threshold: z.number().min(0).max(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  includeReasoning: z.boolean().optional(),
  mode: ThoughtSearchModeSchema.optional(),
})
export type SearchThoughtsBody = z.infer<typeof SearchThoughtsBodySchema>

export const RecordOutcomeBodySchema = z.object({
  outcome: z.enum(['successful', 'partially', 'failed']),
  outcomeNotes: z.string().max(5000).optional(),
})
export type RecordOutcomeBody = z.infer<typeof RecordOutcomeBodySchema>

export const LinkThoughtsBodySchema = z.object({
  targetId: ThoughtIdSchema,
  relation: ThoughtLinkRelationSchema,
  metadata: z.record(z.string(), z.unknown()).optional(),
})
export type LinkThoughtsBody = z.infer<typeof LinkThoughtsBodySchema>

export const RecordThoughtRecallSignalBodySchema = z.object({
  userSignal: ThoughtRecallUserSignalSchema,
})
export type RecordThoughtRecallSignalBody = z.infer<
  typeof RecordThoughtRecallSignalBodySchema
>

/**
 * A verifier's verdict on one applied memory (`PUT /api/v1/agents/thoughts/recalls/:id/outcome`),
 * written with source `verifier`. Supersedes the `user_signal` route, which
 * nothing calls.
 */
export const RecordThoughtRecallOutcomeBodySchema = z.object({
  outcome: z.enum(['pass', 'fail', 'unknown']),
  /** The route writes only a verifier's verdict; a caller may say so explicitly. */
  source: z.literal('verifier').optional(),
}).strict()
export type RecordThoughtRecallOutcomeBody = z.infer<typeof RecordThoughtRecallOutcomeBodySchema>

/**
 * Immutable identity captured when a completed user-triggered run schedules
 * post-run memory consolidation. The queue consumer must never reconstruct
 * billable identity from a channel, mutable membership, or message history.
 */
export const MemoryConsolidationInferenceOriginSchema = z.object({
  actorId: AgentIdSchema,
  actorType: z.literal('system'),
  agentId: AgentIdSchema,
  agentKind: z.literal('system'),
  organizationId: OrganizationIdSchema,
  userId: UserIdSchema,
  teamId: TeamIdSchema,
  projectId: ProjectIdSchema.optional(),
  channelId: ChannelIdSchema,
  threadId: ThreadIdSchema,
  taskId: TaskIdSchema,
  runId: RunIdSchema,
  requestId: NonEmptyStringSchema,
  systemComponent: z.literal('memory-consolidation'),
  toolCallId: NonEmptyStringSchema,
})
export type MemoryConsolidationInferenceOrigin = z.infer<
  typeof MemoryConsolidationInferenceOriginSchema
>

/**
 * Source-run locator and immutable launch scope. The source agent/channel may
 * be a PA system resource, while user/team/project remain the authenticated
 * launch scope used for billing.
 */
export const MemoryConsolidationSourceSchema = z.object({
  agentId: AgentIdSchema,
  organizationId: OrganizationIdSchema,
  userId: UserIdSchema,
  teamId: TeamIdSchema,
  projectId: ProjectIdSchema.optional(),
  channelId: ChannelIdSchema,
  threadId: ThreadIdSchema,
  taskId: TaskIdSchema,
})
export type MemoryConsolidationSource = z.infer<
  typeof MemoryConsolidationSourceSchema
>

/**
 * What a learned memory is (docs/plans/2026-10-02-memory-gating-and-learning.md
 * → "Kinds of memory, and who each is for"). A procedure, template or example
 * is the only kind that may ever be widened to the team.
 */
export const MEMORY_KINDS = [
  'preference', 'knowledge', 'experience', 'procedure', 'template', 'example', 'decision',
] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

/** The four ways a person wants to be treated that follow them everywhere. */
export const MEMORY_CARD_SLOTS = ['form_of_address', 'language', 'tone', 'answer_format'] as const
export type MemoryCardSlot = (typeof MEMORY_CARD_SLOTS)[number]

export const MemoryConsolidationCandidateSchema = z.object({
  content: z.string().trim().min(1).max(1600),
  descriptor: z.string().trim().min(1).max(200).optional(),
  applicability: z.string().trim().min(1).max(400).optional(),
  uncertainty: z.number().min(0).max(1).optional(),
  provenance: z.enum(['observed', 'explicitly-confirmed', 'inferred']).optional(),
  supersedes: z.array(ThoughtIdSchema).max(4).optional(),
  procedure: z.object({ toolNames: z.array(z.string().min(1).max(200)).max(20) }).strict().optional(),
  importance: z.number().min(0).max(1),
  /** The older vocabulary; derived from `kind` when the answer gives only that. */
  memoryCategory: z.enum(['intent', 'reason', 'constraint', 'preference', 'fact']).optional(),
  kind: z.enum(MEMORY_KINDS).optional(),
  /** Who or what the memory is about, in a few words ("Sam", "release notes"). */
  about: z.string().trim().min(1).max(120).optional(),
  /** Who it is about: the person who said it, how the agent works (a preference), or anything else. */
  subject: z.enum(['person', 'agent', 'other']).optional(),
  /** For a preference about the person: the card slot it fills, if any. */
  cardSlot: z.enum(MEMORY_CARD_SLOTS).nullable().optional(),
  /** For a preference about the agent: its working style or its standing instructions. */
  agentDocument: z.enum(['personality', 'instructions']).nullable().optional(),
  sourceMessageIds: z.array(z.string().uuid()).min(1).max(12).refine(
    (ids) => new Set(ids).size === ids.length,
    'Memory candidate sourceMessageIds must be unique',
  ),
  // Classification, asked only of a shared (team) agent's run.
  /** Whether it may be used in front of people outside its source. */
  usableInFrontOfOthers: z.boolean().optional(),
  /** Whether it names anything private to its source. */
  namesPrivate: z.boolean().optional(),
  /** Useful to the team but specific: the same steps with names, numbers and anything misusable removed. */
  generalised: z.string().trim().min(1).max(1600).nullable().optional(),
}).strict().refine(
  (candidate) => candidate.memoryCategory !== undefined || candidate.kind !== undefined,
  'Memory candidate needs a kind',
).refine(candidate => ['procedure', 'template', 'example'].includes(candidate.kind ?? '')
  || (candidate.content.length <= 320 && (candidate.generalised?.length ?? 0) <= 320),
'Non-procedural memories are limited to 320 characters')

export const MemoryConsolidationExtractionSchema = z.object({
  candidates: z.array(MemoryConsolidationCandidateSchema).max(4),
}).strict()
export type MemoryConsolidationExtraction = z.infer<
  typeof MemoryConsolidationExtractionSchema
>

export const RunMemoryConsolidateJobPayloadSchema = z
  .object({
    runId: RunIdSchema,
    taskId: TaskIdSchema,
    origin: MemoryConsolidationInferenceOriginSchema,
    source: MemoryConsolidationSourceSchema,
    /**
     * The asking person's session identity, captured while their turn existed:
     * a job has no session, and admitting what the run learned to the memory
     * service is a request made as that person (docs/standards/agent-memories.md
     * → "Learned recall and admission"). Absent, nothing is admitted.
     */
    uoaIdentity: UoaSessionIdentitySchema.optional(),
  })
  .superRefine((payload, context) => {
    if (payload.origin.actorId !== payload.origin.agentId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Memory consolidation system actorId must match its agentId',
        path: ['origin', 'actorId'],
      })
    }

    const requestId = `memory-consolidation:${payload.runId}`
    if (payload.origin.requestId !== requestId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Memory consolidation requestId must be bound to the source run',
        path: ['origin', 'requestId'],
      })
    }
    if (payload.origin.toolCallId !== `${requestId}:capture`) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Memory consolidation toolCallId must be bound to the source run',
        path: ['origin', 'toolCallId'],
      })
    }
    if (payload.origin.taskId !== payload.taskId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Memory consolidation origin taskId must match the source task',
        path: ['origin', 'taskId'],
      })
    }

    const boundSourceFields = [
      'organizationId',
      'userId',
      'teamId',
      'projectId',
      'channelId',
      'threadId',
      'taskId',
    ] as const
    for (const field of boundSourceFields) {
      if (payload.origin[field] !== payload.source[field]) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Memory consolidation origin ${field} must match its source`,
          path: ['origin', field],
        })
      }
    }
  })
export type RunMemoryConsolidateJobPayload = z.infer<
  typeof RunMemoryConsolidateJobPayloadSchema
>
