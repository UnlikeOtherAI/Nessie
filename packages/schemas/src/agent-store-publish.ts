import { z } from 'zod'

import {
  AGENT_STORE_LIMITS,
  AgentListingDetailSchema,
  AgentListingItemSummarySchema,
  AgentListingStatusSchema,
  AgentListingVersionStatusSchema,
  AgentStoreCategorySchema,
  AgentStoreDocumentRoleSchema,
  AgentStoreMemoryKindSchema,
  AgentStoreOriginSchema,
} from './agent-store.js'
import {
  AgentStoreAudienceSchema,
  AgentStoreFindingDetailSchema,
  AgentStoreFindingSchema,
  AgentStoreGateSchema,
} from './agent-store-findings.js'
import { MessageEmbedOriginSchema } from './jobs.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * The Agent Store — publishing an agent and reviewing a public submission.
 *
 * Plan: docs/plans/2026-10-05-agent-store/01-product.md (lifecycle),
 * 02-preparation-and-checks.md (the gate and the review).
 *
 * Everything here is read by a listing's managers or by a super-admin, never
 * by an installer. The one field that must never reach a reviewer is an
 * item's `sourceText`: the original is its publisher's alone.
 */

// ─── An agent's place in the store ──────────────────────────────────────────

export const AGENT_STORE_NOT_PUBLISHABLE_REASONS = [
  'built_in',
  'helper',
  'external_product',
  'local_model',
  'not_yours_to_edit',
] as const
export const AgentStoreNotPublishableReasonSchema = z.enum(AGENT_STORE_NOT_PUBLISHABLE_REASONS)
export type AgentStoreNotPublishableReason = z.infer<typeof AgentStoreNotPublishableReasonSchema>

/**
 * `GET /api/agents/:agentId/store` — an agent's whole relation to the store in
 * one read: whether this person may publish it and where that stands, and
 * where it came from when somebody added it from a listing. One read, because
 * the agent's page asks both questions every time it opens.
 */
export const AgentStorePublicationSchema = z.object({
  publishable: z.boolean(),
  notPublishableReason: AgentStoreNotPublishableReasonSchema.nullable(),
  /** The audiences this person may publish this agent to, narrowest first. */
  audiences: z.array(AgentStoreAudienceSchema),
  listing: z.object({
    slug: NonEmptyStringSchema,
    name: NonEmptyStringSchema,
    status: AgentListingStatusSchema,
    audience: AgentStoreAudienceSchema.nullable(),
    version: z.number().int().positive().nullable(),
  }).nullable(),
  openVersion: z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    status: AgentListingVersionStatusSchema,
  }).nullable(),
  origin: AgentStoreOriginSchema,
})
export type AgentStorePublication = z.infer<typeof AgentStorePublicationSchema>

/** One row of the agent picker behind "Publish an agent" (`GET /api/agent-store/publishable-agents`). */
export const AgentStorePublishableAgentSchema = z.object({
  agentId: z.string().uuid(),
  name: NonEmptyStringSchema,
  role: z.string(),
  publishable: z.boolean(),
  notPublishableReason: AgentStoreNotPublishableReasonSchema.nullable(),
  listingStatus: AgentListingStatusSchema.nullable(),
  listingAudience: AgentStoreAudienceSchema.nullable(),
  openVersionStatus: AgentListingVersionStatusSchema.nullable(),
})
export type AgentStorePublishableAgent = z.infer<typeof AgentStorePublishableAgentSchema>

export const AgentStorePublishableAgentsResponseSchema = z.object({
  agents: z.array(AgentStorePublishableAgentSchema),
  /** Every match, when the picker asked for its first page (`limit`). */
  total: z.number().int().nonnegative().optional(),
})

/** The picker's search and first page; with neither, every agent (an older admin bundle). */
export const AgentStorePublishableAgentsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().trim().max(80).optional(),
}).strict()

/** Yours a page at a time; with no `limit`, every listing (an older admin bundle). */
export const AgentStoreMineQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
}).strict()
export type AgentStorePublishableAgentsResponse = z.infer<typeof AgentStorePublishableAgentsResponseSchema>

// ─── Step 1: what could travel ──────────────────────────────────────────────

export const AGENT_STORE_DOCUMENT_REFUSALS = ['private_source', 'not_text', 'too_large'] as const
export const AGENT_STORE_SCHEDULE_REFUSALS = ['bound_here'] as const

export const AgentStoreInventoryDocumentSchema = z.object({
  /** The page's id; meaningful only to this agent's managers. */
  id: z.string().uuid(),
  title: z.string(),
  role: AgentStoreDocumentRoleSchema,
  folder: z.string().nullable(),
  updatedAt: TimestampSchema,
  selectable: z.boolean(),
  refusal: z.enum(AGENT_STORE_DOCUMENT_REFUSALS).nullable(),
  /** Ticked when the screen opens: every selectable role but `knowledge`. */
  defaultOn: z.boolean(),
})
export type AgentStoreInventoryDocument = z.infer<typeof AgentStoreInventoryDocumentSchema>

export const AgentStoreInventoryMemorySchema = z.object({
  id: z.string().uuid(),
  kind: AgentStoreMemoryKindSchema,
  /** The memory itself; they are short. */
  text: z.string(),
  learnedAt: TimestampSchema,
})
export type AgentStoreInventoryMemory = z.infer<typeof AgentStoreInventoryMemorySchema>

export const AgentStoreInventoryChecklistSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  steps: z.number().int().nonnegative(),
})

export const AgentStoreInventoryScheduleSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** A `scheduled` trigger's expression, or an `interval` trigger's minutes; the screen words them. */
  cron: z.string().nullable(),
  intervalMinutes: z.number().int().positive().nullable(),
  selectable: z.boolean(),
  refusal: z.enum(AGENT_STORE_SCHEDULE_REFUSALS).nullable(),
})

/** `GET /api/agents/:agentId/store/inventory`. */
export const AgentStoreInventorySchema = z.object({
  /** What the listing form starts from: the agent's own words, or the listing's when one exists. */
  listing: z.object({
    name: z.string(),
    role: z.string(),
    summary: z.string(),
    description: z.string(),
    category: AgentStoreCategorySchema,
    audience: AgentStoreAudienceSchema,
    showPublisher: z.boolean(),
  }),
  /** The next version's number; a change note is required from 2. */
  nextVersion: z.number().int().positive(),
  organizationName: z.string().nullable(),
  teamName: z.string().nullable(),
  documents: z.array(AgentStoreInventoryDocumentSchema),
  memories: z.array(AgentStoreInventoryMemorySchema),
  checklists: z.array(AgentStoreInventoryChecklistSchema),
  schedules: z.array(AgentStoreInventoryScheduleSchema),
  hasPicture: z.boolean(),
  /** What stays, as counts for the sentence under the groups. */
  staying: z.object({
    /** Learned facts, decisions and preferences. */
    memories: z.number().int().nonnegative(),
    privateDocuments: z.number().int().nonnegative(),
    files: z.number().int().nonnegative(),
  }),
})
export type AgentStoreInventory = z.infer<typeof AgentStoreInventorySchema>

export const AgentStoreListingFieldsSchema = z.object({
  name: z.string().trim().min(1).max(AGENT_STORE_LIMITS.nameChars),
  role: z.string().trim().max(AGENT_STORE_LIMITS.roleChars),
  summary: z.string().trim().min(1).max(AGENT_STORE_LIMITS.summaryChars),
  description: z.string().trim().min(1).max(AGENT_STORE_LIMITS.descriptionChars),
  category: AgentStoreCategorySchema,
  /** Required from the second version on; the service refuses its absence there. */
  changeNote: z.string().trim().max(500).nullable(),
}).strict()
export type AgentStoreListingFields = z.infer<typeof AgentStoreListingFieldsSchema>

/** `POST /api/agents/:agentId/store/versions` — start preparing. Instructions always travel and are not named. */
export const AgentStoreDraftBodySchema = z.object({
  listing: AgentStoreListingFieldsSchema,
  audience: AgentStoreAudienceSchema,
  showPublisher: z.boolean(),
  selection: z.object({
    documentIds: z.array(z.string().uuid()).max(AGENT_STORE_LIMITS.documents),
    memoryIds: z.array(z.string().uuid()).max(AGENT_STORE_LIMITS.memories),
    checklistIds: z.array(z.string().uuid()).max(AGENT_STORE_LIMITS.checklists),
    scheduleIds: z.array(z.string().uuid()).max(AGENT_STORE_LIMITS.schedules),
    picture: z.boolean(),
    /** "It shows no person and no company mark." Required with `picture`. */
    pictureAffirmed: z.boolean(),
  }).strict(),
}).strict()
export type AgentStoreDraftBody = z.infer<typeof AgentStoreDraftBodySchema>

export const AgentStoreDraftResultSchema = z.object({ versionId: z.string().uuid() })
export type AgentStoreDraftResult = z.infer<typeof AgentStoreDraftResultSchema>

// ─── Step 2: the prepared version ───────────────────────────────────────────

/**
 * Where one item stands.
 *
 * - `pending`: not rewritten yet.
 * - `checking`: rewritten or edited; the checks are running over its text.
 * - `checked`: every check ran over its current text.
 * - `unprepared`: the rewrite or the model check failed for it; it counts as
 *   unchecked and offers "Start again from the original".
 */
export const AGENT_STORE_ITEM_STATES = ['pending', 'checking', 'checked', 'unprepared'] as const
export const AgentStoreItemStateSchema = z.enum(AGENT_STORE_ITEM_STATES)
export type AgentStoreItemState = z.infer<typeof AgentStoreItemStateSchema>

/** What the rewrite says it took out. Shown as counts; never treated as proof. */
export const AgentStoreRemovedSchema = z.object({
  people: z.number().int().nonnegative(),
  organisations: z.number().int().nonnegative(),
  links: z.number().int().nonnegative(),
  numbers: z.number().int().nonnegative(),
  other: z.number().int().nonnegative(),
})
export type AgentStoreRemoved = z.infer<typeof AgentStoreRemovedSchema>

export const AgentStoreVersionItemSchema = AgentListingItemSummarySchema.extend({
  state: AgentStoreItemStateSchema,
  included: z.boolean(),
  /** False for the two instruction documents and the listing's own text. */
  canExclude: z.boolean(),
  /** The publisher changed the prepared text by hand. */
  edited: z.boolean(),
  removed: AgentStoreRemovedSchema,
  findings: z.array(AgentStoreFindingSchema),
})
export type AgentStoreVersionItem = z.infer<typeof AgentStoreVersionItemSchema>

export const AGENT_STORE_PREPARE_FAILURES = [
  'model_unavailable',
  'source_unreadable',
  'over_limit',
  'agent_gone',
  'internal',
] as const
export const AgentStorePrepareFailureSchema = z.enum(AGENT_STORE_PREPARE_FAILURES)
export type AgentStorePrepareFailure = z.infer<typeof AgentStorePrepareFailureSchema>

/** `GET /api/agent-store/versions/:versionId` — for the listing's managers. */
export const AgentStoreVersionDetailSchema = z.object({
  id: z.string().uuid(),
  number: z.number().int().positive(),
  status: AgentListingVersionStatusSchema,
  audience: AgentStoreAudienceSchema,
  showPublisher: z.boolean(),
  slug: NonEmptyStringSchema,
  /** Null once the source agent is gone. */
  agentId: z.string().uuid().nullable(),
  agentName: z.string(),
  listing: AgentStoreListingFieldsSchema,
  /** The audiences this person may publish this version to. */
  audiences: z.array(AgentStoreAudienceSchema),
  progress: z.object({
    total: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
  }),
  failure: AgentStorePrepareFailureSchema.nullable(),
  items: z.array(AgentStoreVersionItemSchema),
  gate: AgentStoreGateSchema,
  /** Summed over included items. */
  removed: AgentStoreRemovedSchema,
  /** A reviewer's note when changes were requested. */
  reviewNote: z.string().nullable(),
  submittedAt: TimestampSchema.nullable(),
  updatedAt: TimestampSchema,
})
export type AgentStoreVersionDetail = z.infer<typeof AgentStoreVersionDetailSchema>

/** `GET /api/agent-store/versions/:versionId/items/:itemId` — one item, for its publisher. */
export const AgentStoreVersionItemDetailSchema = z.object({
  id: z.string().uuid(),
  preparedText: z.string(),
  /** The original. Present only while the version is editable, and only for a manager. */
  sourceText: z.string().nullable(),
  findings: z.array(AgentStoreFindingDetailSchema),
})
export type AgentStoreVersionItemDetail = z.infer<typeof AgentStoreVersionItemDetailSchema>

/**
 * `PATCH /api/agent-store/versions/:versionId/items/:itemId`. Exactly one of:
 * a new prepared text (re-checked), a change of `included`, or `restart`
 * (rewrite again from the original, discarding edits).
 */
export const AgentStoreItemPatchSchema = z.object({
  preparedText: z.string().max(AGENT_STORE_LIMITS.itemChars).optional(),
  included: z.boolean().optional(),
  restart: z.literal(true).optional(),
}).strict().refine(
  (value) => [value.preparedText, value.included, value.restart].filter((entry) => entry !== undefined).length === 1,
  { message: 'Send exactly one change.' },
)
export type AgentStoreItemPatch = z.infer<typeof AgentStoreItemPatchSchema>

/** `PUT /api/agent-store/versions/:versionId/findings/:findingId/decision`. */
export const AgentStoreFindingDecisionBodySchema = z.object({ keep: z.boolean() }).strict()
export type AgentStoreFindingDecisionBody = z.infer<typeof AgentStoreFindingDecisionBodySchema>

/** `PATCH /api/agent-store/versions/:versionId` — the listing's own words, its audience and byline. */
export const AgentStoreVersionPatchSchema = z.object({
  listing: AgentStoreListingFieldsSchema.optional(),
  audience: AgentStoreAudienceSchema.optional(),
  showPublisher: z.boolean().optional(),
}).strict()
export type AgentStoreVersionPatch = z.infer<typeof AgentStoreVersionPatchSchema>

/** `POST /api/agent-store/versions/:versionId/publish` — listed at once, or sent for review. */
export const AgentStorePublishResultSchema = z.object({
  status: z.enum(['published', 'in_review']),
  slug: NonEmptyStringSchema,
})
export type AgentStorePublishResult = z.infer<typeof AgentStorePublishResultSchema>

/** `POST /api/agent-store/listings/:slug/remove` — a super-admin's reason, shown to the publisher. */
export const AgentStoreRemoveBodySchema = z.object({
  reason: z.string().trim().min(1).max(AGENT_STORE_LIMITS.noteChars),
}).strict()
export type AgentStoreRemoveBody = z.infer<typeof AgentStoreRemoveBodySchema>

/** One row of Yours (`GET /api/agent-store/mine`). */
export const AgentStoreMineRowSchema = z.object({
  slug: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  role: z.string(),
  avatarUrl: z.string().nullable(),
  avatarBackgroundColor: z.string().nullable(),
  agentId: z.string().uuid().nullable(),
  status: AgentListingStatusSchema,
  audience: AgentStoreAudienceSchema.nullable(),
  version: z.number().int().positive().nullable(),
  openVersion: z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    status: AgentListingVersionStatusSchema,
    toFix: z.number().int().nonnegative(),
    toDecide: z.number().int().nonnegative(),
  }).nullable(),
  /** The first words of a reviewer's note or reason, when the row's state is one of theirs. */
  note: z.string().nullable(),
  updatedAt: TimestampSchema,
})
export type AgentStoreMineRow = z.infer<typeof AgentStoreMineRowSchema>

export const AgentStoreMineResponseSchema = z.object({ listings: z.array(AgentStoreMineRowSchema) })
export type AgentStoreMineResponse = z.infer<typeof AgentStoreMineResponseSchema>

// ─── Review (super-admins) ──────────────────────────────────────────────────

export const AGENT_STORE_REVIEW_DECISIONS = ['approve', 'request_changes', 'reject'] as const
export const AgentStoreReviewDecisionSchema = z.enum(AGENT_STORE_REVIEW_DECISIONS)
export type AgentStoreReviewDecision = z.infer<typeof AgentStoreReviewDecisionSchema>

export const AgentStoreReviewStatusSchema = z.enum(['waiting', 'decided'])
export type AgentStoreReviewStatus = z.infer<typeof AgentStoreReviewStatusSchema>

export const AgentStoreSubmissionRowSchema = z.object({
  versionId: z.string().uuid(),
  number: z.number().int().positive(),
  name: NonEmptyStringSchema,
  role: z.string(),
  avatarUrl: z.string().nullable(),
  avatarBackgroundColor: z.string().nullable(),
  /** Resolved when read, for the reviewer alone; never stored on the listing. */
  organizationName: z.string().nullable(),
  publisherName: z.string().nullable(),
  submittedAt: TimestampSchema,
  keptFindings: z.number().int().nonnegative(),
  decision: AgentStoreReviewDecisionSchema.nullable(),
  decidedAt: TimestampSchema.nullable(),
})
export type AgentStoreSubmissionRow = z.infer<typeof AgentStoreSubmissionRowSchema>

/**
 * `GET /api/agent-store/review?status=waiting|decided` — a moderator's queue,
 * bounded rather than paged: everything waiting, oldest first (at most 100),
 * or the 50 most recent decisions. `total` says when there is more than was
 * sent, so the screen can say so.
 */
export const AgentStoreReviewListResponseSchema = z.object({
  submissions: z.array(AgentStoreSubmissionRowSchema),
  waiting: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
})
export type AgentStoreReviewListResponse = z.infer<typeof AgentStoreReviewListResponseSchema>

/** An item as a reviewer reads it: the prepared text's index, with the findings its publisher kept. */
export const AgentStoreSubmissionItemSchema = AgentListingItemSummarySchema.extend({
  findings: z.array(AgentStoreFindingSchema),
})
export type AgentStoreSubmissionItem = z.infer<typeof AgentStoreSubmissionItemSchema>

/**
 * `GET /api/agent-store/review/:versionId` — the listing as it will be seen,
 * with who sent it. `listing` is a preview: its `installs`, `versions` and
 * `manage` are empty, and its `checks.reviewedAt` is null until approval.
 */
export const AgentStoreSubmissionDetailSchema = z.object({
  versionId: z.string().uuid(),
  number: z.number().int().positive(),
  status: AgentListingVersionStatusSchema,
  organizationName: z.string().nullable(),
  publisherName: z.string().nullable(),
  submittedAt: TimestampSchema,
  listing: AgentListingDetailSchema,
  items: z.array(AgentStoreSubmissionItemSchema),
})
export type AgentStoreSubmissionDetail = z.infer<typeof AgentStoreSubmissionDetailSchema>

/** `GET /api/agent-store/review/:versionId/items/:itemId` — never the original text. */
export const AgentStoreSubmissionItemDetailSchema = z.object({
  id: z.string().uuid(),
  text: z.string(),
  findings: z.array(AgentStoreFindingDetailSchema),
})
export type AgentStoreSubmissionItemDetail = z.infer<typeof AgentStoreSubmissionItemDetailSchema>

/** `POST /api/agent-store/review/:versionId/decision`. */
export const AgentStoreReviewDecisionBodySchema = z.object({
  decision: AgentStoreReviewDecisionSchema,
  /** Required for `request_changes` and `reject`; the publisher is shown it. */
  note: z.string().trim().max(AGENT_STORE_LIMITS.noteChars).nullable(),
}).strict().refine(
  (value) => value.decision === 'approve' || (value.note !== null && value.note.length > 0),
  { message: 'A note is required.' },
)
export type AgentStoreReviewDecisionBody = z.infer<typeof AgentStoreReviewDecisionBodySchema>

// ─── Refusals ───────────────────────────────────────────────────────────────

/** Error codes the store's routes answer with; the admin maps each to a catalogue sentence. */
export const AGENT_STORE_ERROR_CODES = [
  'AGENT_STORE_LISTING_NOT_FOUND',
  'AGENT_STORE_VERSION_NOT_FOUND',
  'AGENT_STORE_ITEM_NOT_FOUND',
  'AGENT_STORE_NOT_PUBLISHABLE',
  'AGENT_STORE_AUDIENCE_NOT_ALLOWED',
  'AGENT_STORE_VERSION_OPEN',
  'AGENT_STORE_VERSION_NOT_EDITABLE',
  'AGENT_STORE_ITEM_REQUIRED',
  'AGENT_STORE_ITEM_SHAPE',
  'AGENT_STORE_GATE_NOT_PASSED',
  'AGENT_STORE_OVER_LIMIT',
  'AGENT_STORE_SELECTION_INVALID',
  'AGENT_STORE_CHANGE_NOTE_REQUIRED',
  'AGENT_STORE_PICTURE_NOT_AFFIRMED',
  'AGENT_STORE_ALREADY_DECIDED',
  'AGENT_STORE_INSTALL_REFUSED',
  'AGENT_STORE_INSTALL_CHOICE_INVALID',
  'AGENT_STORE_REVIEWER_REQUIRED',
] as const
export const AgentStoreErrorCodeSchema = z.enum(AGENT_STORE_ERROR_CODES)
export type AgentStoreErrorCode = z.infer<typeof AgentStoreErrorCodeSchema>

// ─── The prepare job ────────────────────────────────────────────────────────

/**
 * One version's preparation: rewrite what is pending, check what is waiting.
 * The job reads item states and nothing else, so the same payload serves the
 * first preparation, a retry, and the re-check after a publisher's edit.
 */
export const AGENT_STORE_PREPARE_TOPIC = 'agent_store.prepare'

export const AgentStorePrepareJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  versionId: z.string().uuid(),
  /**
   * The publisher and their session's UOA identity. A signing deployment
   * refuses a model call without it, so it is absent only where no sign-in
   * provider is configured.
   */
  origin: MessageEmbedOriginSchema.optional(),
}).strict()
export type AgentStorePrepareJobPayload = z.infer<typeof AgentStorePrepareJobPayloadSchema>

/** Every request is its own job: a finished job's key must not swallow the next edit's. */
export const agentStorePrepareJobKey = (input: { versionId: string; requestId: string }): string =>
  ['agent-store-prepare', input.versionId, input.requestId].join(':')
