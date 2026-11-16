import { CrmOptionStyleSchema } from './crm-option-style.js'
import { z } from 'zod'
import { CommsCustomerAuthoritiesSchema } from './comms-customers.js'

import { CommsCustomerKeySchema } from './comms-customers.js'
import { CommsEndpointSchema, CommsLatestMessageSchema } from './customer-comms.js'

/**
 * The Clients Dashboard and the Clients menu counts
 * (docs/plans/2026-09-28-comms/dashboard.md §5). Every count is of open
 * conversations under the same where-builder the Inbox list uses, so a number
 * never disagrees with the queue it opens.
 */

const TeamQuery = { teamId: z.string().uuid().optional() }
const count = z.number().int().nonnegative()

export const CommsAccountAttentionSchema = z.array(z.object({
  endpointId: z.string().uuid(), count,
}).strict())

/** The same new work as one number, each conversation once: what the Clients button says. */
export const CommsAttentionCountSchema = z.object({ count }).strict()
export type CommsAttentionCount = z.infer<typeof CommsAttentionCountSchema>

export const CommsConversationCountsQuerySchema = z.object(TeamQuery).strict()

export const CommsConversationCountsSchema = z.object({
  all: count,
  mine: count,
  assigned: count,
  unassigned: count,
}).strict()
export type CommsConversationCounts = z.infer<typeof CommsConversationCountsSchema>

export const CommsConversationStageCountsQuerySchema = z.object(TeamQuery).strict()

/**
 * Open conversations per lifecycle stage of their contact, the stage read live
 * from the team's CRM as the caller; a stage with none is absent. A count is
 * exact or not given: `unavailable` when the CRM did not answer for every
 * linked contact, or there were more of them than one read may ask it about.
 */
export const CommsConversationStageCountsSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    stages: z.array(z.object({ key: z.string().min(1), count }).strict()),
  }).strict(),
  z.object({ state: z.literal('unavailable') }).strict(),
])
export type CommsConversationStageCounts = z.infer<typeof CommsConversationStageCountsSchema>

export const CommsOverviewQueueTabSchema = z.enum(['open', 'assigned', 'unassigned'])
export type CommsOverviewQueueTab = z.infer<typeof CommsOverviewQueueTabSchema>

/** The Dashboard's Inbox card shows five rows a page. */
export const COMMS_OVERVIEW_QUEUE_PAGE_SIZE = 5

export const CommsOverviewQueueQuerySchema = z.object({
  tab: CommsOverviewQueueTabSchema.default('open'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  ...TeamQuery,
}).strict()

export const CommsOverviewQueueRowSchema = z.object({
  id: z.string().uuid(),
  customerLabel: z.string(),
  customerSeed: z.string(),
  /** The customer's network picture, as on the Inbox row; null for the generated face. */
  pictureUrl: z.string().nullable().default(null),
  provider: CommsEndpointSchema.shape.provider,
  latestMessage: CommsLatestMessageSchema.nullable(),
  oldestNeedsReplyAt: z.string().datetime().nullable(),
  latestMessageAt: z.string().datetime().nullable(),
  assignee: z.object({ userId: z.string().uuid(), label: z.string().nullable() }).strict().nullable(),
}).strict()
export type CommsOverviewQueueRow = z.infer<typeof CommsOverviewQueueRowSchema>

export const CommsOverviewQueueSchema = z.object({
  counts: z.object({ open: count, assigned: count, unassigned: count }).strict(),
  page: z.number().int().min(1),
  pageCount: z.number().int().min(1),
  rows: z.array(CommsOverviewQueueRowSchema).max(COMMS_OVERVIEW_QUEUE_PAGE_SIZE),
}).strict()
export type CommsOverviewQueue = z.infer<typeof CommsOverviewQueueSchema>

export const CommsOverviewTeamQuerySchema = z.object(TeamQuery).strict()

export const CommsOverviewTeamMemberSchema = z.object({
  /** The local principal, when this person has signed in to this organisation. */
  userId: z.string().uuid().nullable(),
  /** The UOA subject in a bound organisation; null on an install with no IdP. */
  uoaSub: z.string().nullable(),
  label: z.string().nullable(),
  openAssigned: count,
}).strict()
export type CommsOverviewTeamMember = z.infer<typeof CommsOverviewTeamMemberSchema>

export const CommsOverviewTeamSchema = z.object({
  members: z.array(CommsOverviewTeamMemberSchema),
}).strict()
export type CommsOverviewTeam = z.infer<typeof CommsOverviewTeamSchema>

export const COMMS_OVERVIEW_TREND_DAYS = [7, 14, 30] as const
export type CommsOverviewTrendDays = (typeof COMMS_OVERVIEW_TREND_DAYS)[number]

export const CommsOverviewTrendQuerySchema = z.object({
  days: z.coerce.number().int().refine(
    (value) => (COMMS_OVERVIEW_TREND_DAYS as readonly number[]).includes(value),
    'days must be 7, 14 or 30',
  ),
  tz: z.string().min(1).max(64),
  ...TeamQuery,
}).strict()

const trendTotals = z.object({ opened: count, closed: count }).strict()

export const CommsOverviewTrendSchema = z.object({
  days: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    opened: count,
    closed: count,
  }).strict()),
  totals: trendTotals,
  previous: trendTotals,
}).strict()
export type CommsOverviewTrend = z.infer<typeof CommsOverviewTrendSchema>

export const CommsOverviewLifecycleQuerySchema = z.object(TeamQuery).strict()

/** Stage metadata, without the separate customer-counting operation. */
export const CommsLifecycleStagesSchema = z.object({
  stages: z.array(CrmOptionStyleSchema.extend({
    key: z.string().min(1), label: z.string().min(1),
  }).strict()),
}).strict()
export type CommsLifecycleStages = z.infer<typeof CommsLifecycleStagesSchema>

/** What a CRM authority answers when asked to count its customers by stage. */
export const CommsLifecycleSummarySchema = z.object({
  stages: z.array(CrmOptionStyleSchema.extend({
    key: z.string().min(1),
    label: z.string().min(1),
    count,
  }).strict()),
  total: count,
}).strict()
export type CommsLifecycleSummary = z.infer<typeof CommsLifecycleSummarySchema>

const lifecycleProvider = CommsCustomerKeySchema.shape.provider

export const CommsOverviewLifecycleSchema = z.discriminatedUnion('state', [
  CommsLifecycleSummarySchema.extend({
    state: z.literal('ready'),
    teamId: z.string().uuid(),
    provider: lifecycleProvider,
  }).strict(),
  z.object({ state: z.literal('not_configured') }).strict(),
  z.object({ state: z.literal('needs_team') }).strict(),
  z.object({ state: z.literal('unavailable'), provider: lifecycleProvider }).strict(),
])
export type CommsOverviewLifecycle = z.infer<typeof CommsOverviewLifecycleSchema>

export const CommsOverviewStagesSchema = z.discriminatedUnion('state', [
  CommsLifecycleStagesSchema.extend({
    state: z.literal('ready'), teamId: z.string().uuid(), provider: lifecycleProvider,
  }).strict(),
  z.object({ state: z.literal('not_configured') }).strict(),
  z.object({ state: z.literal('needs_team') }).strict(),
  z.object({ state: z.literal('unavailable'), provider: lifecycleProvider }).strict(),
])
export type CommsOverviewStages = z.infer<typeof CommsOverviewStagesSchema>

/** One selected team's stage metadata; no customer records or counts. */
export const CommsStageDirectoryEntrySchema = z.object({
  authority: CommsCustomerAuthoritiesSchema.shape.authorities.element.nullable(),
  stages: CommsOverviewStagesSchema,
})
