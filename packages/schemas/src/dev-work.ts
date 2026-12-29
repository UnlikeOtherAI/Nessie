import { z } from 'zod'
import { T3ThreadGroupSchema, T3ThreadOrganizeStateSchema, T3ThreadOrganizeAccessSchema } from '@nessie/executor-protocol/t3-local-sessions'
import { DevBuildReportSchema } from './dev-builds.js'

/**
 * Dev › Work: the tickets being developed, each with the coding sessions that
 * work it (docs/plans/2026-12-07-dev-on-t3/overview.md). A session is either a
 * T3 Code thread Nessie started for the ticket (`t3`) or a session Nessie
 * Computer runs itself (`native`).
 */

export const DEV_STAGE_REASONS = [
  'offline', 'turned_off', 'owner_paused', 'work_paused', 'sessions_off', 'outside_hours',
  'slots_full', 'not_lent', 'platform_mismatch', 'pinned_elsewhere', 'no_access', 'no_machine',
  'hold', 'cancelled', 'pending_request', 'work_failed', 'checks_failed', 'awaiting_delivery',
  'session_failed', 'waiting_machine', 'queued',
] as const
export type DevStageReason = typeof DEV_STAGE_REASONS[number]

const time = z.string().datetime()

/** Where a ticket's development stands, in the order a ticket passes through them. */
export const DevWorkStageSchema = z.enum([
  'waiting',
  'working',
  'needs_you',
  'review',
  'merge_checks',
  'paused',
  'blocked',
  'done',
])
export type DevWorkStage = z.infer<typeof DevWorkStageSchema>

export const DevSessionSourceSchema = z.enum(['t3', 'native'])
export type DevSessionSource = z.infer<typeof DevSessionSourceSchema>

export const DevSessionRoleSchema = z.enum(['implementer', 'reviewer', 'helper'])
export type DevSessionRole = z.infer<typeof DevSessionRoleSchema>

export const DevSessionStateSchema = z.enum([
  'starting',
  'working',
  'waiting',
  'idle',
  'paused',
  'failed',
  'closed',
  'unknown',
])
export type DevSessionState = z.infer<typeof DevSessionStateSchema>

export const DevWriterLineageSchema = z.object({
  workId: z.string().uuid(), generation: z.number().int(), requestKey: z.string().uuid(),
  repository: z.string(), branch: z.string().nullable(), base: z.string().nullable(),
  threadId: z.string().nullable(), parentThreadId: z.string().nullable(), head: z.string().nullable(),
  configuredModel: z.string().nullable(), configuredEffort: z.string().nullable(),
  observedModel: z.string().nullable(), observedEffort: z.string().nullable(),
  active: z.boolean(),
}).strict()

export const DevSessionOrganizeStateSchema = T3ThreadOrganizeStateSchema

/** What Nessie last learned about the group of a ticket session. T3 Code leaves the group out of a read while
 * Thread groups is off, so a missing group proves nothing without a capability check on that Computer.
 * `project` marks the group new sessions of the same team and project join by default. `checkedAt` is when this
 * Computer last had groups off, or closed to Nessie, with something left to do. */
const placedInGroup = { group: T3ThreadGroupSchema, project: z.literal(true).optional(),
  checkedAt: z.string().datetime().optional() }
export const DevT3GroupStateSchema = z.discriminatedUnion('choice', [
  // Seen in this group. `wake`: joining it snoozed the session, and Nessie could not undo that yet.
  z.object({ choice: z.literal('grouped'), ...placedInGroup, wake: z.literal(true).optional() }),
  // To be put in this group: the one from before a move, or one Nessie `asked` for without an answer while the
  // session was awake.
  z.object({ choice: z.literal('wanted'), ...placedInGroup, asked: z.literal(true).optional() }),
  // Taken out of its group, or started without one.
  z.object({ choice: z.literal('none') }),
  z.object({ choice: z.literal('unavailable'), checkedAt: z.string().datetime() }),
])
export type DevT3GroupState = z.infer<typeof DevT3GroupStateSchema>

export const DevSessionOrganizeSchema = DevSessionOrganizeStateSchema
  .extend(T3ThreadOrganizeAccessSchema.shape)
  .strict()
export type DevSessionOrganize = z.infer<typeof DevSessionOrganizeSchema>

export const DevWorkSessionSchema = z.object({
  organize: DevSessionOrganizeSchema.nullable().optional(),
  /** A T3 link id or a native session id; unique together with `source`. */
  id: z.string().min(1).max(200),
  source: DevSessionSourceSchema,
  lineage: DevWriterLineageSchema.optional(),
  role: DevSessionRoleSchema,
  title: z.string().max(300),
  state: DevSessionStateSchema,
  /** What it waits on a person for; `answerableHere` is false when only its own app can answer. */
  waiting: z.object({
    kind: z.enum(['approval', 'question', 'secret']),
    answerableHere: z.boolean(),
  }).strict().nullable(),
  machine: z.object({ id: z.string().uuid().nullable(), label: z.string().max(200) }).strict().nullable(),
  provider: z.string().max(60).nullable(),
  model: z.string().max(120).nullable(),
  /** The session that started this one, for sub-agent threads. */
  parentId: z.string().max(200).nullable(),
  startedAt: time.nullable(),
  updatedAt: time,
  /** Opens the same thread in T3 Code; null for a native session or when T3 gives no link. */
  openUrl: z.string().url().nullable(),
  /** Nessie's own session screen for a native session; null for a T3 thread. */
  watchPath: z.string().max(300).nullable(),
}).strict()
export type DevWorkSession = z.infer<typeof DevWorkSessionSchema>

export const DevPullRequestSchema = z.object({
  url: z.string().url(),
  number: z.number().int().positive(),
  state: z.enum(['open', 'merged', 'closed']),
  checks: z.enum(['passing', 'failing', 'pending']).nullable(),
}).strict()
export type DevPullRequest = z.infer<typeof DevPullRequestSchema>

export const DEV_WORK_SESSIONS_MAX = 50

export const DevWorkItemSchema = z.object({
  taskId: z.string().uuid(),
  key: z.string().max(40),
  title: z.string().max(300),
  project: z.object({ id: z.string().uuid(), name: z.string().max(200) }).strict(),
  board: z.object({ id: z.string().uuid(), name: z.string().max(200) }).strict().nullable(),
  column: z.string().max(200).nullable(),
  stage: DevWorkStageSchema,
  /** Why it is in its stage, as a code the page words: e.g. `slots_full`, `outside_hours`, `hold`. */
  stageReason: z.string().max(60).nullable(),
  agent: z.object({ id: z.string().uuid(), name: z.string().max(200) }).strict().nullable(),
  sessions: z.array(DevWorkSessionSchema).max(DEV_WORK_SESSIONS_MAX),
  pullRequest: DevPullRequestSchema.nullable(),
  startedAt: time.nullable(),
  updatedAt: time,
}).strict()
export type DevWorkItem = z.infer<typeof DevWorkItemSchema>

export const DevWorkListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(400).optional(),
  /** `open` (default) leaves finished tickets out; `done` lists only them. */
  view: z.enum(['open', 'done']).default('open'),
}).strict()
export type DevWorkListQuery = z.infer<typeof DevWorkListQuerySchema>

/** `GET /api/v1/executors/dev/work`: tickets waiting on the reader first, then by latest change. */
export const DevWorkListSchema = z.object({
  items: z.array(DevWorkItemSchema).max(100),
  /** The reader's own sessions that belong to no ticket. */
  other: z.array(DevWorkSessionSchema).max(100),
  nextCursor: z.string().max(400).nullable(),
}).strict()
export type DevWorkList = z.infer<typeof DevWorkListSchema>

export const DevWorkEventSchema = z.object({
  id: z.string().max(200),
  at: time,
  /** A code the page words: `started`, `session_started`, `session_finished`, `review_requested`, … */
  kind: z.string().max(60),
  /** A session id from `sessions` when the event is about one. */
  sessionId: z.string().max(200).nullable(),
  detail: z.string().max(500).nullable(),
  repositoryTriggerId: z.string().uuid().optional(),
  repositoryFeedbackStatus: z.enum(['observed', 'partial', 'unverified', 'waiting', 'sent', 'superseded', 'unmatched']).optional(),
}).strict()
export type DevWorkEvent = z.infer<typeof DevWorkEventSchema>

const tokens = z.number().int().nonnegative().safe().nullable()

/** Opt-in header sent by clients that accept `provider` and `agentRows` on `DevTicketUsage`. */
export const TICKET_USAGE_DETAIL_HEADER = 'x-nessie-ticket-usage-detail'

/** Who paid for Nessie's own agent inference on this ticket, distinct from external coding harnesses. */
export const DevTicketAgentBillingSchema = z.enum(['billed', 'subscription', 'local'])
export type DevTicketAgentBilling = z.infer<typeof DevTicketAgentBillingSchema>

export const DevTicketAgentUsageRowSchema = z.object({
  billing: DevTicketAgentBillingSchema,
  provider: z.string().max(120),
  model: z.string().max(200),
  calls: z.number().int().positive(),
  /** Everything sent to the model: uncached input, cache reads and cache writes combined. */
  inputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  outputTokens: tokens,
}).strict()
export type DevTicketAgentUsageRow = z.infer<typeof DevTicketAgentUsageRowSchema>

/**
 * What a ticket's coding harnesses (`rows`, T3 Code sessions and their
 * delegated subagents, not billed by Nessie) and Nessie's own agents
 * (`agentRows`, differentiated by billing source) used. A null count is one
 * nobody reported. With `incompleteRuns` the counts are a lower bound.
 */
export const DevTicketUsageSchema = z.object({
  rows: z.array(z.object({
    role: DevSessionRoleSchema,
    /** Canonical T3 provider driver (e.g. `codex`, `claudeAgent`, `antigravity`), or null if unreported. */
    provider: z.string().max(64).nullable().default(null),
    /** Empty when the provider named no model. */
    models: z.array(z.string().max(200)).max(8),
    effort: z.string().max(200).nullable(),
    runs: z.number().int().positive(),
    failedRuns: z.number().int().nonnegative(),
    /** Extra starts of the same run, after a retry or a steer. */
    restarts: z.number().int().nonnegative(),
    /** Runs whose usage is missing or only partly reported. */
    incompleteRuns: z.number().int().nonnegative(),
    /** Everything sent to the model: cache reads, cache writes and subagents included. */
    inputTokens: tokens,
    cacheReadTokens: tokens,
    cacheWriteTokens: tokens,
    /** Everything the model wrote, subagents included. */
    outputTokens: tokens,
    /** The part of the input and output above that subagents and compaction used. */
    subagentInputTokens: tokens,
    subagentOutputTokens: tokens,
  }).strict()).max(50),
  /** Nessie's own agent runs on this ticket (CTO, workers), split by billing source, provider and model. */
  agentRows: z.array(DevTicketAgentUsageRowSchema).max(50).default([]),
  /** Earlier runs T3 no longer returned when Nessie first asked. */
  missingRuns: z.number().int().nonnegative(),
}).strict()
export type DevTicketUsage = z.infer<typeof DevTicketUsageSchema>

/** `GET /api/v1/executors/dev/work/:taskId`: one ticket's development, newest event first. */
export const DevWorkDetailSchema = DevWorkItemSchema.extend({
  /** Where the ticket opens on its board. */
  ticketPath: z.string().max(300),
  /** The ticket's work conversation, when the reader may open it. */
  threadPath: z.string().max(300).nullable(),
  events: z.array(DevWorkEventSchema).max(200),
  builds: DevBuildReportSchema.optional(),
  /** Absent for a ticket with no T3 Code thread; empty rows mean nothing was reported yet. */
  usage: DevTicketUsageSchema.optional(),
}).strict()
export type DevWorkDetail = z.infer<typeof DevWorkDetailSchema>

// ─── A T3 thread's log ───────────────────────────────────────────────────

export const DevLogEntrySchema = z.object({
  id: z.string().max(200),
  at: time.nullable(),
  kind: z.enum(['user', 'assistant', 'tool', 'status']),
  text: z.string().max(20_000),
  /** Set for `tool`: the command or tool, how it ended, and its output when T3 returned one. */
  tool: z.object({
    name: z.string().max(200),
    status: z.enum(['running', 'succeeded', 'failed']).nullable(),
    output: z.string().max(20_000).nullable(),
  }).strict().nullable(),
  truncated: z.boolean(),
}).strict()
export type DevLogEntry = z.infer<typeof DevLogEntrySchema>

/** `GET /api/v1/executors/dev/sessions/:sessionId/log`: oldest first within a page; `before` pages back. */
export const DevSessionLogSchema = z.object({
  session: DevWorkSessionSchema,
  entries: z.array(DevLogEntrySchema).max(200),
  /** Pass as `before` for older entries; null at the start of the thread. */
  olderCursor: z.string().max(400).nullable(),
  /** Pass as `after` to read only what is new. */
  newestCursor: z.string().max(400).nullable(),
}).strict()
export type DevSessionLog = z.infer<typeof DevSessionLogSchema>

export const DevSessionLogQuerySchema = z.object({
  before: z.string().max(400).optional(),
  after: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict()
export type DevSessionLogQuery = z.infer<typeof DevSessionLogQuerySchema>

// ─── T3 Code environments connected to Dev ───────────────────────────────

export const DevEnvironmentStateSchema = z.enum(['connected', 'unreachable', 'signed_out'])
export type DevEnvironmentState = z.infer<typeof DevEnvironmentStateSchema>

/** One person's T3 Code environment, connected through Apps and registered for Dev. */
export const DevEnvironmentSchema = z.object({
  id: z.string().uuid(),
  label: z.string().max(200),
  /** The paired computer it runs on, so that computer's hours, slots and pause apply. */
  machineId: z.string().uuid().nullable(),
  state: DevEnvironmentStateSchema,
  viewerOwns: z.boolean(),
  /** The agents its owner lets work through it; names only. */
  agents: z.array(z.object({ id: z.string().uuid(), name: z.string().max(200) }).strict()).max(50),
  projects: z.array(z.object({ id: z.string().max(200), title: z.string().max(200) }).strict()).max(200),
}).strict()
export type DevEnvironment = z.infer<typeof DevEnvironmentSchema>

export const DevEnvironmentsResponseSchema = z.object({
  environments: z.array(DevEnvironmentSchema).max(200),
  /** The viewer's connected T3 Code apps not yet registered for Dev. */
  unregistered: z.array(z.object({ instanceId: z.string().uuid(), label: z.string().max(200) }).strict()).max(50),
}).strict()
export type DevEnvironmentsResponse = z.infer<typeof DevEnvironmentsResponseSchema>

export const DevEnvironmentCreateSchema = z.object({
  instanceId: z.string().uuid(),
  machineId: z.string().uuid().nullable(),
}).strict()
export type DevEnvironmentCreate = z.infer<typeof DevEnvironmentCreateSchema>

export const DevEnvironmentUpdateSchema = z.object({ machineId: z.string().uuid().nullable() }).strict()
export type DevEnvironmentUpdate = z.infer<typeof DevEnvironmentUpdateSchema>

/** Stable identity of the T3 Code connector, independent of the display name. */
export const DEV_T3_CATALOG_ID = '18a49f30-470a-41df-987a-130bfaa63842'
