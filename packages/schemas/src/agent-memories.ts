import { z } from 'zod'
import { PaginationParamsSchema } from '@nessie/executor-protocol/api'

/**
 * The Memories view and its service connection
 * (docs/standards/agent-memories.md).
 *
 * Two halves. The `Remember*` schemas are the subset of remember.ninja's
 * `/v1/learning/*` wire contract (`@remember-ninja/learning`) that Nessie
 * sends and reads — copied by shape rather than imported, so a private
 * package never becomes an install dependency. Wire inputs Nessie must echo
 * byte for byte (the source-authorization request, sources, cohorts) are
 * strict; outputs Nessie only reads tolerate fields added later. The
 * `AgentMemory*` and `MemoryConnection*` schemas are Nessie's own API for the
 * admin.
 */

const RememberIdSchema = z.string().min(1).max(512)
const RememberHashSchema = z.string().regex(/^[a-f0-9]{64}$/)
const RememberEpochSchema = z.number().int().nonnegative()

export const REMEMBER_CARD_SLOTS = ['form_of_address', 'language', 'tone', 'answer_format'] as const
export const RememberCardSlotSchema = z.enum(REMEMBER_CARD_SLOTS)
export type RememberCardSlot = z.infer<typeof RememberCardSlotSchema>

export const REMEMBER_ROLES = ['preference', 'constraint', 'knowledge', 'experience', 'procedure', 'template', 'example'] as const
export const RememberRoleSchema = z.enum(REMEMBER_ROLES)
export type RememberRole = z.infer<typeof RememberRoleSchema>

export const REMEMBER_STATES = ['candidate', 'provisional', 'active', 'suspended', 'stale', 'rejected', 'superseded', 'tombstoned'] as const
export const RememberStateSchema = z.enum(REMEMBER_STATES)
export type RememberState = z.infer<typeof RememberStateSchema>

export const RememberRiskSchema = z.enum(['read_only', 'reversible_write', 'consequential_write'])

/** A personal cohort with no agent follows its person across the team. */
export const RememberCohortSchema = z.discriminatedUnion('scope', [
  z.object({
    agentId: RememberIdSchema.nullable(),
    organizationId: RememberIdSchema,
    scope: z.literal('personal'),
    subject: RememberIdSchema,
    teamId: RememberIdSchema,
  }).strict(),
  z.object({
    agentId: RememberIdSchema,
    organizationId: RememberIdSchema,
    scope: z.literal('shared'),
    subject: z.null(),
    teamId: RememberIdSchema,
  }).strict(),
])
export type RememberCohort = z.infer<typeof RememberCohortSchema>

/**
 * Where a memory was learned, by Nessie reference. `scopeKey` is the place
 * (`channel:<id>`, `project:<id>`, `team:<id>`, `user:<id>`, ...) the one
 * source gate compares; evidence without one is unknown and never passes.
 */
export const RememberSourceSchema = z.object({
  epoch: RememberEpochSchema,
  id: RememberIdSchema,
  kind: z.enum(['message', 'run_event', 'tool_call', 'artifact', 'knowledge_version', 'memory_revision']),
  revision: RememberIdSchema,
  rootId: RememberIdSchema,
  scopeKey: RememberIdSchema.optional(),
  sectionAnchor: RememberIdSchema.optional(),
}).strict()
export type RememberSource = z.infer<typeof RememberSourceSchema>

export const RememberEvidenceSchema = z.object({
  relation: z.enum(['supports', 'contradicts', 'derived_from', 'instruction_dependency']),
  sectionAnchor: RememberIdSchema.optional(),
  source: RememberSourceSchema,
}).strict()
export type RememberEvidence = z.infer<typeof RememberEvidenceSchema>

export const RememberRevisionSchema = z.object({
  applicability: z.string(),
  bundleHash: RememberHashSchema.optional(),
  canonicalHash: RememberHashSchema,
  cardSlot: RememberCardSlotSchema.nullable().optional(),
  cohort: RememberCohortSchema,
  createdAt: z.number().int().nonnegative(),
  descriptor: z.string(),
  evidence: z.array(RememberEvidenceSchema),
  manifest: z.record(z.string(), z.unknown()).nullable(),
  markdown: z.string(),
  parentRevisionId: RememberIdSchema.nullable(),
  recordId: RememberIdSchema,
  revalidateAfter: z.number().int().nonnegative().nullable(),
  revisionId: RememberIdSchema,
  risk: RememberRiskSchema,
  role: RememberRoleSchema,
  state: RememberStateSchema,
  stateAt: RememberEpochSchema.nullable().optional(),
  stateReason: z.object({ code: z.string() }).passthrough().nullable().optional(),
  support: z.string(),
  suspensionReason: z.string().nullable().optional(),
  teamId: RememberIdSchema,
})
export type RememberRevision = z.infer<typeof RememberRevisionSchema>

export const RememberDescriptorSchema = z.object({
  applicability: z.string(),
  /** What a use report names the exact bundle by. */
  bundleHash: RememberHashSchema.optional(),
  cohort: RememberCohortSchema,
  descriptor: z.string(),
  recordId: RememberIdSchema,
  revisionId: RememberIdSchema,
  role: RememberRoleSchema,
  state: RememberStateSchema,
  teamId: RememberIdSchema,
})
export type RememberDescriptor = z.infer<typeof RememberDescriptorSchema>

export const RememberRetrievalSchema = z.object({
  mode: z.enum(['list', 'lexical', 'hybrid']),
  queryProfile: z.string().nullable(),
  queryVector: z.enum(['supplied', 'computed', 'unavailable', 'not_requested']),
})

export const RememberDiscoverOutputSchema = z.object({
  descriptors: z.array(RememberDescriptorSchema),
  nextOffset: RememberEpochSchema.nullable(),
  retrieval: RememberRetrievalSchema,
})

export const RememberCardEntrySchema = z.object({
  agentSpecific: z.boolean(),
  recordId: RememberIdSchema,
  revisionId: RememberIdSchema,
  role: z.enum(['preference', 'constraint']),
  slot: RememberCardSlotSchema.nullable(),
  sources: z.array(RememberSourceSchema),
  text: z.string(),
})
export type RememberCardEntry = z.infer<typeof RememberCardEntrySchema>

export const RememberCardOutputSchema = z.discriminatedUnion('status', [
  z.object({ revision: RememberHashSchema, status: z.literal('unchanged') }),
  z.object({
    entries: z.array(RememberCardEntrySchema),
    omitted: RememberEpochSchema,
    revision: RememberHashSchema,
    slots: z.array(RememberCardEntrySchema),
    status: z.literal('current'),
  }),
])

export const RememberMaterialiseOutputSchema = z.discriminatedUnion('status', [
  z.object({
    estimatedTokens: RememberEpochSchema,
    revision: RememberRevisionSchema,
    status: z.literal('materialised'),
  }),
  z.object({ reason: z.string(), status: z.literal('not_materialised') }),
])

export const RememberAckSchema = z.object({ acknowledged: z.literal(true) })

export const RememberReceiptSchema = z.object({
  disposition: z.enum(['committed', 'no_change', 'sealed_without_learning']),
  revisionId: RememberIdSchema.nullable(),
})

/** Bound into every human request by Nessie's signed memory context. */
export const RememberBindingSchema = z.object({
  agentId: RememberIdSchema,
  bodyHash: RememberHashSchema,
  destinationId: RememberIdSchema,
  grantId: RememberIdSchema,
  localOrganizationId: RememberIdSchema,
  localTeamId: RememberIdSchema,
  operation: z.enum(['memory.read', 'memory.write']),
  organizationId: RememberIdSchema,
  requestId: RememberIdSchema,
  runId: RememberIdSchema.nullable(),
  subject: RememberIdSchema,
  teamId: RememberIdSchema,
  tokenVersion: RememberEpochSchema,
}).strict()
export type RememberBinding = z.infer<typeof RememberBindingSchema>

export const RememberAdmissionAuthoritySchema = z.object({
  approvalRef: RememberIdSchema.nullable(),
  explicitSubjectInstruction: z.boolean(),
  markdownHash: RememberHashSchema,
  mayActivate: z.boolean(),
  mayEdit: z.boolean(),
  risk: RememberRiskSchema,
  role: RememberRoleSchema,
  support: z.enum(['unverified', 'supported', 'contradicted', 'insufficient']),
}).strict()
export type RememberAdmissionAuthority = z.infer<typeof RememberAdmissionAuthoritySchema>

/** What Remember asks Nessie's source-authorize endpoint (strict: echoed back exactly). */
export const RememberSourceAuthorizationRequestSchema = z.object({
  binding: RememberBindingSchema,
  cohort: RememberCohortSchema.nullable(),
  processorId: RememberIdSchema.nullable(),
  requestHash: RememberHashSchema,
  revisionSources: z.array(z.object({
    cohort: RememberCohortSchema,
    revisionId: RememberIdSchema,
    sources: z.array(RememberSourceSchema).min(1).max(100),
  }).strict()).max(100),
  sources: z.array(RememberSourceSchema).max(1000),
}).strict()
export type RememberSourceAuthorizationRequest = z.infer<typeof RememberSourceAuthorizationRequestSchema>

export const RememberSourceDecisionSchema = z.object({
  admission: RememberAdmissionAuthoritySchema.nullable(),
  allowedRevisionIds: z.array(RememberIdSchema).max(100),
  allowedSources: z.array(RememberSourceSchema).max(1000),
  binding: RememberBindingSchema,
  checkedAt: RememberEpochSchema,
  cohort: RememberCohortSchema.nullable(),
  expiresAt: RememberEpochSchema,
  mayForget: z.boolean(),
  mayProcess: z.boolean(),
  processorId: RememberIdSchema.nullable(),
  requestHash: RememberHashSchema,
  verificationHash: RememberHashSchema.nullable(),
}).strict()
export type RememberSourceDecision = z.infer<typeof RememberSourceDecisionSchema>

// ─── Nessie's own API for the admin ─────────────────────────────────────────

/** Why the connection is not usable, in words the page can say. */
export const MEMORY_CONNECTION_FAILURES = [
  /** This Nessie has no memory service: NESSIE_REMEMBER_URL is not set. */
  'not_configured',
  /** The person has no linked UOA sign-in in this team. */
  'identity_required',
  /**
   * The two services are not paired: Remember is not switched on, or it does
   * not hold this Nessie's secret and origins. An operator's to fix; never a
   * verdict on one request.
   */
  'not_paired',
  /** Remember answered and refused this request (the source check included). */
  'refused',
  /** Remember did not answer, or could not reach Nessie's source check. */
  'unavailable',
] as const
export const MemoryConnectionFailureSchema = z.enum(MEMORY_CONNECTION_FAILURES)
export type MemoryConnectionFailure = z.infer<typeof MemoryConnectionFailureSchema>

export const MemoryConnectionStatusSchema = z.object({
  configured: z.boolean(),
  /** The memory service's origin, when configured. */
  service: z.string().nullable(),
  /** Whether the viewer's own UOA sign-in can be delegated in this team. */
  identityReady: z.boolean(),
})
export type MemoryConnectionStatus = z.infer<typeof MemoryConnectionStatusSchema>

const MemoryConnectionLegSchema = z.object({
  failure: MemoryConnectionFailureSchema.nullable(),
  ok: z.boolean(),
})

export const MemoryConnectionCheckSchema = z.object({
  checkedAt: z.string(),
  read: MemoryConnectionLegSchema,
  write: MemoryConnectionLegSchema,
})
export type MemoryConnectionCheck = z.infer<typeof MemoryConnectionCheckSchema>

export const AgentMemorySettingsSchema = z.object({
  /** May the viewer turn memory on or off for this agent (the agent page's Save authority)? */
  canChange: z.boolean(),
  connection: MemoryConnectionStatusSchema,
  enabled: z.boolean(),
  /** Why the viewer may not change it, when they may not. */
  refusal: z.string().nullable(),
})
export type AgentMemorySettings = z.infer<typeof AgentMemorySettingsSchema>

export const AgentMemorySettingsBodySchema = z.object({ enabled: z.boolean() }).strict()

export const AGENT_MEMORY_SCOPES = ['personal', 'shared'] as const
export const AgentMemoryScopeSchema = z.enum(AGENT_MEMORY_SCOPES)
export type AgentMemoryScope = z.infer<typeof AgentMemoryScopeSchema>

export const AgentMemoryListQuerySchema = PaginationParamsSchema.extend({
  direction: z.literal('forward').optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
  store: z.enum(['local', 'remember', 'learned']).default('remember'),
  query: z.string().max(2000).optional(),
  scope: AgentMemoryScopeSchema.default('personal'),
}).strict()

const LearningEvidenceProjectionSchema = z.object({
  applied: z.number().int().nonnegative(), passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(), canSetReliable: z.boolean(), lastAppliedRunId: z.string().nullable(),
  lastSuccessfulRunHref: z.string().nullable().optional(),
  reliableRefusal: z.enum(['requires_trials', 'write_denied', 'retired']).nullable().optional(),
  stateReason: z.enum(['passed_in_runs', 'failed_in_run', 'failed_trial', 'marked_reliable',
    'marked_unreliable', 'corrected', 'forgotten']).nullable(),
})

export const AgentMemoryItemSchema = z.object({
  store: z.enum(['local', 'remember']).optional(),
  /** Learned by another agent of the team: readable here, changed through that agent. */
  otherAgent: z.boolean(),
  recordId: z.string(),
  revisionId: z.string(),
  role: RememberRoleSchema,
  scope: AgentMemoryScopeSchema,
  slot: RememberCardSlotSchema.nullable(),
  state: RememberStateSchema,
  learning: LearningEvidenceProjectionSchema.optional(),
  /** A card entry's full text, or a learned record's one-line description. */
  text: z.string(),
})
export type AgentMemoryItem = z.infer<typeof AgentMemoryItemSchema>

export const AgentMemoryListSchema = z.object({
  /** The person's card — personal scope, first page, no search — else null. */
  card: z.object({
    entries: z.array(AgentMemoryItemSchema),
    omitted: z.number().int().nonnegative(),
    slots: z.array(AgentMemoryItemSchema),
  }).nullable(),
  nextOffset: z.number().int().nonnegative().nullable(),
  records: z.array(AgentMemoryItemSchema),
  retrieval: z.enum(['list', 'lexical', 'hybrid']),
  scope: AgentMemoryScopeSchema,
})
export type AgentMemoryList = z.infer<typeof AgentMemoryListSchema>

export const AgentMemorySourceSchema = z.object({
  /** How many pieces of evidence came from this place. */
  count: z.number().int().positive(),
  href: z.string().nullable(),
  kind: z.enum(['channel', 'project', 'team', 'organization', 'personal', 'document', 'other']),
  label: z.string().nullable(),
})
export type AgentMemorySource = z.infer<typeof AgentMemorySourceSchema>

export const AgentMemoryDetailSchema = z.object({
  learning: LearningEvidenceProjectionSchema.optional(),
  /** Linked service records retain reviewed draft correction semantics. */
  correctionState: z.enum(['active', 'draft']).optional(),
  store: z.enum(['local', 'remember']).optional(),
  canEdit: z.boolean(),
  canForget: z.boolean(),
  createdAt: z.string(),
  descriptor: z.string(),
  markdown: z.string(),
  otherAgent: z.boolean(),
  recordId: z.string(),
  revisionId: z.string(),
  role: RememberRoleSchema,
  scope: AgentMemoryScopeSchema,
  slot: RememberCardSlotSchema.nullable(),
  sources: z.array(AgentMemorySourceSchema),
  state: RememberStateSchema,
})
export type AgentMemoryDetail = z.infer<typeof AgentMemoryDetailSchema>

export const AgentMemoryEditBodySchema = z.object({
  markdown: z.string().max(100_000).refine((value) => value.trim().length > 0, 'A memory cannot be empty.'),
  requestId: z.string().uuid(),
}).strict()

export const AgentMemoryEditResultSchema = z.object({
  revisionId: z.string().nullable(),
  state: z.enum(['draft', 'active']),
})
export type AgentMemoryEditResult = z.infer<typeof AgentMemoryEditResultSchema>
