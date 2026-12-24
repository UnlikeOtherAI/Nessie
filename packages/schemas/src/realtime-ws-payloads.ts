import { z } from 'zod'
import { AgentIdSchema, ChannelIdSchema, RunIdSchema, TaskIdSchema, ThreadIdSchema, UserIdSchema, ProjectIdSchema } from '@nessie/executor-protocol/ids'
import { isAppPagePath } from './app-pages.js'
import { AgentStatusSchema, RunStatusSchema, TaskStatusSchema } from './lifecycle.js'
import { MessageRoleSchema } from '@nessie/executor-protocol/messaging'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

export const AgentStatusEventSchema = z.object({
  agentId: AgentIdSchema,
  status: AgentStatusSchema,
  since: TimestampSchema,
  currentRunId: RunIdSchema.optional(),
  currentToolName: z.string().optional(),
  currentToolStartedAt: TimestampSchema.optional(),
})
export type AgentStatusEvent = z.infer<typeof AgentStatusEventSchema>
export const AgentToolStartEventSchema = z.union([
  z.object({
    agentId: AgentIdSchema,
    runId: RunIdSchema,
    toolName: NonEmptyStringSchema,
    inputSummary: z.string(),
  }),
  z.object({
    agentId: AgentIdSchema,
    runId: RunIdSchema,
    restricted: z.literal(true),
  }),
])
export type AgentToolStartEvent = z.infer<typeof AgentToolStartEventSchema>
export const AgentToolEndEventSchema = z.object({
  agentId: AgentIdSchema,
  runId: RunIdSchema,
  toolName: NonEmptyStringSchema,
  durationMs: z.number().int().nonnegative(),
  success: z.boolean(),
})
export type AgentToolEndEvent = z.infer<typeof AgentToolEndEventSchema>
export const AgentSpawnedEventSchema = z.object({
  parentId: AgentIdSchema,
  childId: AgentIdSchema,
  taskId: TaskIdSchema,
})
export type AgentSpawnedEvent = z.infer<typeof AgentSpawnedEventSchema>
export const AgentUpdatedEventSchema = z.object({ agentId: AgentIdSchema })
export type AgentUpdatedEvent = z.infer<typeof AgentUpdatedEventSchema>
export const RunUpdatedEventSchema = z.object({
  runId: RunIdSchema,
  agentId: AgentIdSchema,
  status: RunStatusSchema,
})
export type RunUpdatedEvent = z.infer<typeof RunUpdatedEventSchema>
export const AgentTodoUpdatedEventSchema = z.object({
  agentId: AgentIdSchema,
  todoId: z.string().uuid(),
})
export type AgentTodoUpdatedEvent = z.infer<typeof AgentTodoUpdatedEventSchema>
export const TaskUpdatedEventSchema = z.object({
  taskId: TaskIdSchema,
  status: TaskStatusSchema,
})
export const ApprovalNeededEventSchema = z.object({
  taskId: TaskIdSchema,
  approvalId: NonEmptyStringSchema,
  agentId: AgentIdSchema,
  action: NonEmptyStringSchema,
  reason: z.string(),
})
export const MessageNewEventSchema = z.object({
  agentId: AgentIdSchema.optional(),
  authorUserId: UserIdSchema.optional(),
  channelId: ChannelIdSchema.optional(),
  messageId: NonEmptyStringSchema,
  role: MessageRoleSchema,
  // Absent exactly when `restricted` is true: WS scopes are channel- and
  // organization-wide, so a preview would reach every connected member
  // regardless of entitlement. A restricted message publishes content-free and
  // entitled clients refetch through the gated list endpoint. Declaring this
  // optional is load-bearing — `publishWs` parses through `WsEventSchema`, so a
  // required `contentPreview` made the content-free publish throw and fail the
  // run instead of closing the wire.
  contentPreview: z.string().optional(),
  restricted: z.literal(true).optional(),
  // Server-created history cards refresh the transcript without an alert.
  silent: z.literal(true).optional(),
  threadId: ThreadIdSchema,
})
export type MessageNewEvent = z.infer<typeof MessageNewEventSchema>
// sp-messaging slice: message lifecycle event schemas
export const MessageUpdatedEventSchema = z.object({
  messageId: NonEmptyStringSchema,
  threadId: ThreadIdSchema,
  // Optional for the same reason `message.new`'s is: WS scopes are channel- and
  // organisation-wide, so a preview here reaches every connected member
  // regardless of entitlement. A restricted edit publishes `restricted: true`
  // and no preview; entitled clients refetch through the gated list.
  contentPreview: z.string().optional(),
  restricted: z.literal(true).optional(),
  editedAt: TimestampSchema,
})
export type MessageUpdatedEvent = z.infer<typeof MessageUpdatedEventSchema>
export const MessageDisclosureChangedEventSchema = z.object({
  messageId: NonEmptyStringSchema,
  threadId: ThreadIdSchema,
})
export type MessageDisclosureChangedEvent = z.infer<typeof MessageDisclosureChangedEventSchema>
export const MessageDeletedEventSchema = z.object({
  messageId: NonEmptyStringSchema,
  threadId: ThreadIdSchema,
  deletedAt: TimestampSchema,
})
export type MessageDeletedEvent = z.infer<typeof MessageDeletedEventSchema>
// Message-level reply threads (#233): reply-created + root metadata-updated.
export const MessageReplyEventSchema = z.object({
  agentId: AgentIdSchema.optional(),
  authorUserId: UserIdSchema.optional(),
  channelId: ChannelIdSchema.optional(),
  messageId: NonEmptyStringSchema,
  rootMessageId: NonEmptyStringSchema,
  role: MessageRoleSchema,
  // Optional for the same reason as `message.new`: a restricted reply is
  // published content-free rather than previewed to the whole channel.
  contentPreview: z.string().optional(),
  restricted: z.literal(true).optional(),
  threadId: ThreadIdSchema,
})
export type MessageReplyEvent = z.infer<typeof MessageReplyEventSchema>
export const MessageReplyMetaEventSchema = z.object({
  channelId: ChannelIdSchema.optional(),
  threadId: ThreadIdSchema,
  rootMessageId: NonEmptyStringSchema,
  replyCount: z.number().int().nonnegative(),
  lastReplyAt: TimestampSchema.optional(),
  replyParticipantIds: z.array(z.string().uuid()),
})
export type MessageReplyMetaEvent = z.infer<typeof MessageReplyMetaEventSchema>
export const ThreadReadEventSchema = z.object({
  refreshReadState: z.boolean().optional(),
  rootMessageId: z.string().uuid().optional(),
  threadId: ThreadIdSchema,
})
export type ThreadReadEvent = z.infer<typeof ThreadReadEventSchema>
export const ApprovalResolvedEventSchema = z.object({
  approvalId: NonEmptyStringSchema,
  taskId: TaskIdSchema,
  /**
   * Absent for an approval a paired MCP credential opened — there is no `Agent`
   * row behind one.
   *
   * `publishWs` parses against this schema and throws on a mismatch, and the
   * resolve route publishes *after* the mutation and its effect have committed.
   * So a required field here does not refuse a bad publish; it turns a resolve
   * that fully succeeded into a 400, and a person watching a document actually
   * get published is told it failed. The type map above and this schema have to
   * move together — the typechecker cannot see the gap between them.
   *
   * A build running the previous schema drops an `agentId`-less event rather
   * than crashing on it; its only consumer invalidates a query, so the worst a
   * swap costs is a stale badge until the next read.
   */
  agentId: AgentIdSchema.optional(),
  outcome: z.enum(['approved', 'rejected', 'expired']),
  resolverId: NonEmptyStringSchema.optional(),
  resolvedAt: TimestampSchema,
})
export type ApprovalResolvedEvent = z.infer<typeof ApprovalResolvedEventSchema>

export const CardUpdatedEventSchema = z.object({
  cardId: NonEmptyStringSchema,
  messageId: NonEmptyStringSchema,
  threadId: ThreadIdSchema,
  status: z.enum(['resolved', 'expired', 'cancelled']),
})
export type CardUpdatedEvent = z.infer<typeof CardUpdatedEventSchema>

// User alerts (#246): additive kinds per the #225 realtime registry.
export const AlertCreatedEventSchema = z.object({
  userId: UserIdSchema,
  isAnnouncement: z.boolean().optional(),
  kind: z.enum(['mention', 'task_assigned', 'knowledge_published', 'knowledge_shared']),
  messageId: z.string().uuid().optional(),
  threadId: ThreadIdSchema.optional(),
  channelId: ChannelIdSchema.optional(),
  actorUserId: UserIdSchema.optional(),
  actorAgentId: AgentIdSchema.optional(),
  createdAt: TimestampSchema,
})
export type AlertCreatedEvent = z.infer<typeof AlertCreatedEventSchema>
export const AlertReadEventSchema = z.object({
  userId: UserIdSchema,
  alertIds: z.array(z.string().uuid()),
  channelId: ChannelIdSchema.optional(),
  readAt: TimestampSchema,
})
export type AlertReadEvent = z.infer<typeof AlertReadEventSchema>

const CallStatusSchema = z.enum(['ringing', 'active', 'ended', 'missed', 'declined', 'cancelled'])
const CallInviteStateSchema = z.enum(['ringing', 'accepted', 'declined', 'missed', 'cancelled'])
/** Recipient-private refresh hint. Read call details through the authenticated selected-team route. */
export const CallIncomingSignalSchema = z.object({
  callId: z.string().uuid(), channelId: ChannelIdSchema, revision: z.number().int().nonnegative(),
}).strict()
export type CallIncomingSignal = z.infer<typeof CallIncomingSignalSchema>

/** Ephemeral presentation assembled from an authorized CallRecord; never a realtime payload. */
export const CallIncomingEventSchema = z.object({
  callId: z.string().uuid(),
  channelId: ChannelIdSchema,
  channelName: z.string(),
  caller: z.object({
    id: UserIdSchema,
    displayName: z.string().nullable(),
    avatarUrl: z.string().nullable(),
  }),
  meetingUri: z.string().url(),
  expiresAt: TimestampSchema,
  revision: z.number().int().nonnegative(),
})
export type CallIncomingEvent = z.infer<typeof CallIncomingEventSchema>
export const CallInviteUpdatedEventSchema = z.object({
  callId: z.string().uuid(),
  userId: UserIdSchema,
  state: CallInviteStateSchema,
  revision: z.number().int().nonnegative(),
})
export type CallInviteUpdatedEvent = z.infer<typeof CallInviteUpdatedEventSchema>
export const CallUpdatedEventSchema = z.object({
  callId: z.string().uuid(),
  channelId: ChannelIdSchema,
  status: CallStatusSchema,
  revision: z.number().int().nonnegative(),
})
export type CallUpdatedEvent = z.infer<typeof CallUpdatedEventSchema>

export const DashboardUpdatedEventSchema = z.object({
  dashboardId: z.string().uuid(),
  revision: z.number().int().positive(),
})
export type DashboardUpdatedEvent = z.infer<typeof DashboardUpdatedEventSchema>

/**
 * A project's boards have new or changed work — an external source finished a
 * sync, or a write-back came back.
 *
 * Content-free on purpose: it carries a project id and nothing else, on the
 * organisation scope (there is no project scope), and the client's refetch is
 * entitlement-checked. A project id reaching somebody who is not a member
 * therefore reveals nothing they can read. Same reasoning as
 * `dashboard.updated`.
 */
export const BoardUpdatedEventSchema = z.object({
  projectId: z.string().uuid(),
  ticketRulesChanged: z.literal(true).optional(),
})
export type BoardUpdatedEvent = z.infer<typeof BoardUpdatedEventSchema>

/**
 * A part of a ticket that changed, named for the reads that can hold it: the
 * comments and the files a ticket dialog shows, its checklist, the documents
 * linked to it, its place in an epic, and what it waits for. A board card
 * counts `comments`, `files` and unfinished `dependencies` and lists an epic's
 * tickets, so those are also what the project's lists carry. A name says nothing about what was written.
 */
export const TaskActivityChangeSchema = z.enum(['comments', 'files', 'checklist', 'evals', 'documents', 'grouping', 'dependencies'])
export type TaskActivityChange = z.infer<typeof TaskActivityChangeSchema>
/** At least one part: the wire refuses an empty list, so a writer cannot publish one. */
export type TaskActivityChanges = readonly [TaskActivityChange, ...TaskActivityChange[]]

/**
 * Parts of a ticket changed — added, edited, removed, or applied by a sync.
 *
 * Content-free for the `board.updated` reason: ids and these part names only,
 * on the ticket's team scope, and the client's refetch of what they name is
 * entitlement-checked, so a task id reaching a non-member reveals nothing they
 * can read.
 *
 * `changes` is a new key inside the unchanged envelope, as `board.updated`'s
 * `ticketRulesChanged` was. A reader on the previous build drops a key it does
 * not know and refreshes everything; a writer on it publishes no key, which a
 * current reader answers the same way (`task-activity-contract.test.ts`).
 */
export const TaskActivityEventSchema = z.object({
  taskId: TaskIdSchema,
  projectId: z.string().uuid(),
  changes: z.array(TaskActivityChangeSchema).min(1).optional(),
})
export type TaskActivityEvent = z.infer<typeof TaskActivityEventSchema>

/**
 * One of the recipient's own executor conversation leases was opened, used,
 * or ended. Published only on the holder's `user` scope — never a channel —
 * because a lease names a machine the rest of the room may not know about;
 * and ids only, so the client's refetch of `GET /api/v1/executors/executor-leases` stays
 * the one place the lease is read.
 */
export const ExecutorLeaseChangedEventSchema = z.object({
  leaseId: z.string().uuid(),
  threadId: ThreadIdSchema,
})
export type ExecutorLeaseChangedEvent = z.infer<typeof ExecutorLeaseChangedEventSchema>

/**
 * A conversation's title changed — the short name the model gave it after its
 * first message, or a person's rename. Content-free, on the room's channel scope:
 * the title is refetched through `GET /api/v1/agents/threads/:threadId/conversation`,
 * whose read is the entitlement check, and `agentId` names the list to
 * refresh. A new name inside the unchanged envelope, so an older client
 * ignores it.
 */
export const ConversationUpdatedEventSchema = z.object({
  agentId: AgentIdSchema,
  channelId: ChannelIdSchema,
  threadId: ThreadIdSchema,
})
export type ConversationUpdatedEvent = z.infer<typeof ConversationUpdatedEventSchema>

/** Menu metadata changed. The recipient reads one resource through its own entitlement. */
export const DirectoryUpdatedEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('person'), id: z.string().min(1).max(200), source: z.literal('local').optional() }),
  z.object({ kind: z.literal('agent'), id: AgentIdSchema }),
  z.object({ kind: z.literal('channel'), id: ChannelIdSchema }),
  z.object({ kind: z.literal('project'), id: ProjectIdSchema }),
  z.object({ kind: z.literal('knowledge-page'), id: z.string().uuid(), spaceId: z.string().uuid(),
    previousSpaceId: z.string().uuid().optional() }),
  z.object({ kind: z.literal('knowledge-space'), id: z.string().uuid() }),
  z.object({ kind: z.literal('contact-list'), id: z.string().uuid() }),
  z.object({ kind: z.literal('comms-endpoint'), id: z.string().uuid() }),
  z.object({ kind: z.literal('connected-mail-account'), id: z.string().uuid(), source: z.enum(['mailbox', 'gmail']) }),
  z.object({ kind: z.literal('crm-stages'), id: z.string().uuid() }),
  z.object({ kind: z.literal('calendar'), id: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('dashboard'), id: z.string().uuid() }),
  z.object({ kind: z.literal('favorite'), id: z.string().min(1).max(200) }),
])
export type DirectoryUpdatedEvent = z.infer<typeof DirectoryUpdatedEventSchema>

/**
 * An agent takes the person to a page they asked for. On that person's `user`
 * scope only, and acted on by one window: the one that sent `messageId`, while
 * it still shows that conversation (docs/standards/help-and-navigation.md).
 */
export const PageOpenEventSchema = z.object({
  messageId: z.string().uuid(),
  threadId: ThreadIdSchema,
  path: z.string().refine(isAppPagePath),
})
export type PageOpenEvent = z.infer<typeof PageOpenEventSchema>
