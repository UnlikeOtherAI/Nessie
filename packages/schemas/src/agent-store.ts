import { z } from 'zod'

import {
  AgentStoreAudienceSchema,
  AgentStoreDetectorSchema,
} from './agent-store-findings.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { AgentModelTierSchema } from './model-tier-plan.js'

/**
 * The Agent Store — the wire contract of the catalogue a person browses and
 * adds from (`/api/v1/agents/agent-store`). Publishing and review are in
 * `agent-store-publish.ts`; the checks' vocabulary in `agent-store-findings.ts`.
 *
 * Plan: docs/plans/2026-10-05-agent-store/overview.md.
 *
 * A listing is a publication: a prepared copy of an agent, never the agent.
 * Nothing here carries the source agent's id, a person, an original text or a
 * credential — these records are read by people outside the publisher's team,
 * and for a public listing outside its organisation.
 */

// ─── Vocabulary ─────────────────────────────────────────────────────────────

/** Fixed order: the shelves are drawn in it, so a listing never moves down the page. */
export const AGENT_STORE_CATEGORIES = [
  'sales',
  'support',
  'marketing',
  'engineering',
  'operations',
  'finance',
  'people',
  'research',
  'writing',
  'personal',
  'other',
] as const
export const AgentStoreCategorySchema = z.enum(AGENT_STORE_CATEGORIES)
export type AgentStoreCategory = z.infer<typeof AgentStoreCategorySchema>

export const AGENT_LISTING_STATUSES = ['draft', 'listed', 'withdrawn', 'removed'] as const
export const AgentListingStatusSchema = z.enum(AGENT_LISTING_STATUSES)
export type AgentListingStatus = z.infer<typeof AgentListingStatusSchema>

/** What an item is. `listing` is the listing's own name, summary and description, checked like any other text. */
export const AGENT_STORE_ITEM_KINDS = [
  'listing',
  'identity',
  'working_rules',
  'document',
  'memory',
  'checklist',
  'schedule',
] as const
export const AgentStoreItemKindSchema = z.enum(AGENT_STORE_ITEM_KINDS)
export type AgentStoreItemKind = z.infer<typeof AgentStoreItemKindSchema>

/** How items are grouped wherever a person reads them, in this order. */
export const AGENT_STORE_ITEM_GROUPS = [
  'listing',
  'instructions',
  'documents',
  'learned',
  'checklists',
  'schedules',
] as const
export const AgentStoreItemGroupSchema = z.enum(AGENT_STORE_ITEM_GROUPS)
export type AgentStoreItemGroup = z.infer<typeof AgentStoreItemGroupSchema>

const GROUP_OF_KIND: Record<AgentStoreItemKind, AgentStoreItemGroup> = {
  checklist: 'checklists',
  document: 'documents',
  identity: 'instructions',
  listing: 'listing',
  memory: 'learned',
  schedule: 'schedules',
  working_rules: 'instructions',
}
export const agentStoreItemGroup = (kind: AgentStoreItemKind): AgentStoreItemGroup => GROUP_OF_KIND[kind]

/** A document's role in the agent's Documents home; the two instruction roles are their own item kinds. */
export const AGENT_STORE_DOCUMENT_ROLES = ['knowledge', 'template', 'example', 'procedure', 'experience'] as const
export const AgentStoreDocumentRoleSchema = z.enum(AGENT_STORE_DOCUMENT_ROLES)
export type AgentStoreDocumentRole = z.infer<typeof AgentStoreDocumentRoleSchema>

/** The kinds of learned memory that may travel. Facts, decisions and preferences never do. */
export const AGENT_STORE_MEMORY_KINDS = ['procedure', 'template', 'example', 'experience'] as const
export const AgentStoreMemoryKindSchema = z.enum(AGENT_STORE_MEMORY_KINDS)
export type AgentStoreMemoryKind = z.infer<typeof AgentStoreMemoryKindSchema>

/** What an agent asked for on the publishing side that only a grant can give. Declared, never carried. */
export const AGENT_STORE_GRANT_NEEDS = [
  'mailbox',
  'send_mail',
  'connected_mailbox',
  'calendar',
  'cloud_browser',
  'computer',
  'deep_water',
  'protected_tools',
] as const
export const AgentStoreGrantNeedSchema = z.enum(AGENT_STORE_GRANT_NEEDS)
export type AgentStoreGrantNeed = z.infer<typeof AgentStoreGrantNeedSchema>

/** Limits a version is refused over, by name. Mirrored on the publish screen's inventory. */
export const AGENT_STORE_LIMITS = {
  checklists: 20,
  descriptionChars: 2000,
  documents: 80,
  itemChars: 64 * 1024,
  items: 400,
  memories: 300,
  nameChars: 60,
  noteChars: 2000,
  roleChars: 80,
  schedules: 10,
  summaryChars: 120,
  versionChars: 4 * 1024 * 1024,
} as const

// ─── The card ───────────────────────────────────────────────────────────────

/** What a version holds, by true count. A zero is left out on screen, never printed. */
export const AgentListingCountsSchema = z.object({
  documents: z.number().int().nonnegative(),
  procedures: z.number().int().nonnegative(),
  /** Learned templates and examples together. */
  examples: z.number().int().nonnegative(),
  /** Learned experiences. */
  lessons: z.number().int().nonnegative(),
  checklists: z.number().int().nonnegative(),
  schedules: z.number().int().nonnegative(),
})
export type AgentListingCounts = z.infer<typeof AgentListingCountsSchema>

export const AgentListingSummarySchema = z.object({
  id: z.string().uuid(),
  /** Stable and unique on this Nessie; the listing page's key. */
  slug: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  role: z.string(),
  summary: z.string(),
  category: AgentStoreCategorySchema,
  /** The published version's audience; null on a listing that is not listed. */
  audience: AgentStoreAudienceSchema.nullable(),
  status: AgentListingStatusSchema,
  /** A Nessie-served path under the listing's own visibility, or nothing. */
  avatarUrl: z.string().nullable(),
  avatarBackgroundColor: z.string().nullable(),
  counts: AgentListingCountsSchema,
  /** The published version's number and date; null before the first publication. */
  version: z.number().int().positive().nullable(),
  publishedAt: TimestampSchema.nullable(),
  /** The publishing organisation's name, only when its publisher chose to be named. */
  publisherName: z.string().nullable(),
  /** How many teams added it — only on a public listing, and only from three. */
  installCount: z.number().int().positive().nullable(),
  /** Whether the reader's selected team already has an agent added from it. */
  installedHere: z.boolean(),
})
export type AgentListingSummary = z.infer<typeof AgentListingSummarySchema>

export const AgentStoreCategoryCountSchema = z.object({
  category: AgentStoreCategorySchema,
  /** Listings visible to this reader in the category under the audience narrowing. */
  count: z.number().int().nonnegative(),
})
export type AgentStoreCategoryCount = z.infer<typeof AgentStoreCategoryCountSchema>

/** The audience strip's value: every audience, or one. */
export const AGENT_STORE_AUDIENCE_FILTERS = ['all', 'global', 'organization', 'team'] as const
export const AgentStoreAudienceFilterSchema = z.enum(AGENT_STORE_AUDIENCE_FILTERS)
export type AgentStoreAudienceFilter = z.infer<typeof AgentStoreAudienceFilterSchema>

/**
 * `GET /api/v1/agents/agent-store/listings` — one bounded page.
 *
 * Like the app catalogue's: with no category it is a slice per category, with
 * one it is that shelf's page, with a query it is the ranked top results. The
 * counts are aggregates over the unsliced set, so the client filters nothing
 * and re-sorts nothing.
 */
export const AgentStoreListQuerySchema = z.object({
  audience: AgentStoreAudienceFilterSchema.default('all'),
  category: AgentStoreCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
  query: z.string().trim().max(200).optional(),
}).strict()
export type AgentStoreListQuery = z.infer<typeof AgentStoreListQuerySchema>

export const AgentStoreListResponseSchema = z.object({
  listings: z.array(AgentListingSummarySchema),
  categories: z.array(AgentStoreCategoryCountSchema),
  /** Visible to this reader per audience, before query or category narrowing. */
  audienceCounts: z.object({
    all: z.number().int().nonnegative(),
    global: z.number().int().nonnegative(),
    organization: z.number().int().nonnegative(),
    team: z.number().int().nonnegative(),
  }),
})
export type AgentStoreListResponse = z.infer<typeof AgentStoreListResponseSchema>

// ─── The listing page ───────────────────────────────────────────────────────

/** An app the agent used, resolved for the reader's selected team. */
export const AgentListingAppNeedSchema = z.object({
  /** The app catalogue's key; never a connection, endpoint or credential. */
  catalogueKey: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  /** This Nessie's app page for it, when it has one. */
  appSlug: z.string().nullable(),
  state: z.enum(['connected', 'connectable', 'unavailable']),
})
export type AgentListingAppNeed = z.infer<typeof AgentListingAppNeedSchema>

/**
 * The model the agent was published on: for an agent on the organisation's
 * models, the model its tier ran on there. A recommendation; the installer
 * chooses. A person's own model is never recommended.
 */
export const AgentListingModelHintSchema = z.object({
  provider: NonEmptyStringSchema,
  model: NonEmptyStringSchema,
  displayName: NonEmptyStringSchema,
  /**
   * The tier the agent ran on when it was published. An installer's agent
   * starts on the same tier under its own team's residency. Absent on a
   * listing published before tiers.
   */
  tier: AgentModelTierSchema.nullable().optional(),
})
export type AgentListingModelHint = z.infer<typeof AgentListingModelHintSchema>

export const AgentListingVersionRecordSchema = z.object({
  number: z.number().int().positive(),
  publishedAt: TimestampSchema,
  /** The publisher's own words on what changed; null on a first version. */
  changeNote: z.string().nullable(),
  current: z.boolean(),
})
export type AgentListingVersionRecord = z.infer<typeof AgentListingVersionRecordSchema>

/** An agent in the reader's selected team that was added from this listing and that they may see. */
export const AgentListingInstallRecordSchema = z.object({
  agentId: z.string().uuid(),
  agentName: NonEmptyStringSchema,
  version: z.number().int().positive(),
})
export type AgentListingInstallRecord = z.infer<typeof AgentListingInstallRecordSchema>

/** What the Checks tab states. Dates and counts, never a score. */
export const AgentListingChecksSchema = z.object({
  checkedAt: TimestampSchema.nullable(),
  /** When a super-admin approved it; null on a listing nobody at Nessie has read. */
  reviewedAt: TimestampSchema.nullable(),
  /** Findings the publisher kept, by item — the reader can open the item, never the model's reason. */
  kept: z.array(z.object({
    itemId: z.string().uuid(),
    itemTitle: z.string(),
    detector: AgentStoreDetectorSchema,
  })),
})
export type AgentListingChecks = z.infer<typeof AgentListingChecksSchema>

export const AGENT_STORE_INSTALL_REFUSALS = ['cannot_create_agents', 'not_listed'] as const
export const AgentStoreInstallRefusalSchema = z.enum(AGENT_STORE_INSTALL_REFUSALS)

/** A manager's view of a version that is not published yet. */
export const AGENT_LISTING_VERSION_STATUSES = [
  'preparing',
  'failed',
  'draft',
  'in_review',
  'changes_requested',
  'published',
  'superseded',
  'rejected',
  'discarded',
] as const
export const AgentListingVersionStatusSchema = z.enum(AGENT_LISTING_VERSION_STATUSES)
export type AgentListingVersionStatus = z.infer<typeof AgentListingVersionStatusSchema>

/** Whether a status still accepts edits to its items. */
export const isEditableAgentListingVersion = (status: AgentListingVersionStatus): boolean =>
  status === 'draft' || status === 'changes_requested'

/** Present only for somebody who may manage the listing. */
export const AgentListingManageSchema = z.object({
  /** The agent it was published from, while that agent still exists. */
  sourceAgentId: z.string().uuid().nullable(),
  /** The one version that is neither published nor terminal, when there is one. */
  openVersion: z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    status: AgentListingVersionStatusSchema,
    audience: AgentStoreAudienceSchema,
    updatedAt: TimestampSchema,
  }).nullable(),
  /** The last thing a reviewer said about this listing, quoted to its managers only. */
  lastDecision: z.object({
    decision: z.enum(['changes_requested', 'rejected', 'removed']),
    note: z.string(),
    decidedAt: TimestampSchema,
  }).nullable(),
  /** Teams that added it, as a number; never which. */
  installCount: z.number().int().nonnegative(),
  canPublishVersion: z.boolean(),
  canWithdraw: z.boolean(),
  /** A super-admin on a public listing. */
  canRemove: z.boolean(),
})
export type AgentListingManage = z.infer<typeof AgentListingManageSchema>

/** `GET /api/v1/agents/agent-store/listings/:slug`. */
export const AgentListingDetailSchema = AgentListingSummarySchema.extend({
  description: z.string(),
  needs: z.object({
    apps: z.array(AgentListingAppNeedSchema),
    grants: z.array(AgentStoreGrantNeedSchema),
  }),
  modelHint: AgentListingModelHintSchema.nullable(),
  /** It delegated to a team of specialists that the listing does not include. */
  worksWithTeam: z.boolean(),
  versions: z.array(AgentListingVersionRecordSchema),
  installs: z.array(AgentListingInstallRecordSchema),
  checks: AgentListingChecksSchema,
  viewer: z.object({
    canInstall: z.boolean(),
    installRefusal: AgentStoreInstallRefusalSchema.nullable(),
  }),
  manage: AgentListingManageSchema.nullable(),
})
export type AgentListingDetail = z.infer<typeof AgentListingDetailSchema>

// ─── What is inside ─────────────────────────────────────────────────────────

/** One item of the published version, without its text. */
export const AgentListingItemSummarySchema = z.object({
  id: z.string().uuid(),
  kind: AgentStoreItemKindSchema,
  title: z.string(),
  /** A document's role; null on every other kind. */
  documentRole: AgentStoreDocumentRoleSchema.nullable(),
  /** A learned memory's kind; null on every other kind. */
  memoryKind: AgentStoreMemoryKindSchema.nullable(),
  /** A document's folder path inside the Documents home, when it sat in one. */
  folder: z.string().nullable(),
  position: z.number().int().nonnegative(),
  chars: z.number().int().nonnegative(),
})
export type AgentListingItemSummary = z.infer<typeof AgentListingItemSummarySchema>

/** `GET /api/v1/agents/agent-store/listings/:slug/items` — the published version's items; `listing` is not among them. */
export const AgentListingItemsResponseSchema = z.object({
  items: z.array(AgentListingItemSummarySchema),
})
export type AgentListingItemsResponse = z.infer<typeof AgentListingItemsResponseSchema>

/** `GET /api/v1/agents/agent-store/listings/:slug/items/:itemId` — the text exactly as the agent will be given it. */
export const AgentListingItemTextSchema = z.object({
  id: z.string().uuid(),
  text: z.string(),
})
export type AgentListingItemText = z.infer<typeof AgentListingItemTextSchema>

// ─── Adding one ─────────────────────────────────────────────────────────────

/** A builtin tool the agent used, offered on the installing side. */
export const AgentInstallToolSchema = z.object({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
})
export type AgentInstallTool = z.infer<typeof AgentInstallToolSchema>

/**
 * `GET /api/v1/agents/agent-store/listings/:slug/install-plan` — everything the add
 * dialog needs that depends on the reader's selected team.
 */
export const AgentInstallPlanSchema = z.object({
  name: NonEmptyStringSchema,
  /** The selected team's name, resolved when read, for the dialog's title. */
  teamName: z.string().nullable(),
  modelHint: AgentListingModelHintSchema.nullable(),
  /**
   * The tier the listing recommends, for the dialog to start on: the one it
   * was published on, when this team is offered it. Null when it is not, or
   * when the listing was published on a person's own model or before tiers.
   */
  modelTier: AgentModelTierSchema.nullable().optional(),
  counts: AgentListingCountsSchema,
  tools: z.array(AgentInstallToolSchema),
  apps: z.array(AgentListingAppNeedSchema),
  grants: z.array(AgentStoreGrantNeedSchema),
})
export type AgentInstallPlan = z.infer<typeof AgentInstallPlanSchema>

/**
 * `POST /api/v1/agents/agent-store/listings/:slug/install`. Every choice is the
 * installer's. The model is exactly one of a tier of the organisation's models
 * (`modelTier`) or the installer's own model (`provider` + `model`); the
 * install refuses both or neither (`AGENT_MODEL_SELECTION_CONFLICT`).
 */
export const AgentInstallBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  visibility: z.enum(['team', 'private']),
  modelTier: AgentModelTierSchema.optional(),
  provider: NonEmptyStringSchema.optional(),
  model: NonEmptyStringSchema.optional(),
  /** Set when the chosen model spends the installer's own linked plan. */
  modelSubscriptionId: z.string().uuid().nullable().default(null),
  include: z.object({
    documents: z.boolean(),
    learned: z.boolean(),
    checklists: z.boolean(),
    schedules: z.boolean(),
  }).strict(),
  /** Builtin tool ids to switch on; anything not offered by the plan is refused. */
  tools: z.array(NonEmptyStringSchema).max(200),
  /** Catalogue keys of connected apps to switch on. */
  apps: z.array(NonEmptyStringSchema).max(100),
}).strict()
export type AgentInstallBody = z.infer<typeof AgentInstallBodySchema>

export const AgentInstallResultSchema = z.object({
  agentId: z.string().uuid(),
  name: NonEmptyStringSchema,
})
export type AgentInstallResult = z.infer<typeof AgentInstallResultSchema>

/**
 * Where an agent came from, on its own About tab — part of
 * `GET /api/v1/agents/:agentId/store`, and the answer of
 * `POST /api/v1/agents/:agentId/store/load-learned`; null for an agent nobody
 * added from the store.
 */
export const AgentStoreOriginSchema = z.object({
  /** Only the original installer who still owns this agent may retry learned-memory loading. */
  canLoadLearned: z.boolean(),
  /** Null when the listing is no longer visible to the reader. */
  listing: z.object({ slug: NonEmptyStringSchema, name: NonEmptyStringSchema }).nullable(),
  version: z.number().int().positive(),
  /** The listed version's number when it is newer than the one this agent came from. */
  newerVersion: z.number().int().positive().nullable(),
  /** What it learned, as the listing held it and as it was filed here; equal once all are loaded. */
  learned: z.object({
    total: z.number().int().nonnegative(),
    filed: z.number().int().nonnegative(),
  }),
  /** What is still to set up, from the agent's own current state. */
  pending: z.object({
    apps: z.array(AgentListingAppNeedSchema),
    grants: z.array(AgentStoreGrantNeedSchema),
    pausedSchedules: z.number().int().nonnegative(),
  }),
}).nullable()
export type AgentStoreOrigin = z.infer<typeof AgentStoreOriginSchema>
