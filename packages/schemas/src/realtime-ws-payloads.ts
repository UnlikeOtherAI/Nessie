import { z } from 'zod'
import { UserAlertKindSchema } from './alert-records.js'
import { AgentIdSchema, ChannelIdSchema, RunIdSchema, TaskIdSchema, ThreadIdSchema, UserIdSchema, ProjectIdSchema } from '@nessie/executor-protocol/ids'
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
/**
 * The people this message alerts as mentioned — the list its writer handed to
 * the `mention` alerts and to the push (`mentionUserIds` on `push.dispatch`),
 * card respondents included. Omitted when it alerts nobody, and absent from an
 * older publisher, which reads as an ordinary message. The open app uses it to
 * judge its banner under the person's Mentions switch rather than Channel
 * messages (`shouldSuppressPushForPreferences`).
 *
 * Carried on a restricted message too: the `mention` `alert.created` frame
 * already names each of these people on the same channel scope, so the list
 * discloses nothing that frame does not.
 */
export const MessageMentionUserIdsSchema = z.array(UserIdSchema).min(1).optional()
/**
 * Set on an organisation announcement. The push rings an announcement's
 * audience under `announcements`, which no switch turns off; the open app
 * judges its banner the same way instead of under Channel messages. Absent
 * from an older publisher, which reads as an ordinary message.
 */
export const MessageIsAnnouncementSchema = z.literal(true).optional()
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
  mentionUserIds: MessageMentionUserIdsSchema,
  isAnnouncement: MessageIsAnnouncementSchema,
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
  mentionUserIds: MessageMentionUserIdsSchema,
  isAnnouncement: MessageIsAnnouncementSchema,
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
/**
 * One durable alert row arrived for `userId`. Ids only: the bell reads what it
 * says through the entitlement-scoped `GET /api/alerts`. Every kind is
 * accepted because the frame is inert to an older build — the previous API
 * forwards it to the recipient's own connections without parsing, and the
 * admin reads only `userId` (docs/standards/user-alerts.md, "Live delivery").
 */
export const AlertCreatedEventSchema = z.object({
  userId: UserIdSchema,
  /** The row itself; absent on the `mention` frames written beside a message. */
  alertId: z.string().uuid().optional(),
  isAnnouncement: z.boolean().optional(),
  kind: UserAlertKindSchema,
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
})
export type BoardUpdatedEvent = z.infer<typeof BoardUpdatedEventSchema>

/**
 * A ticket's comments, attachments or labels changed — added, edited, removed,
 * or applied by a sync.
 *
 * Content-free for the `board.updated` reason: ids only, on the organisation
 * scope, and the client's refetch of the comments/attachments reads is
 * entitlement-checked, so a task id reaching a non-member reveals nothing they
 * can read. A new name inside the unchanged envelope, so a replica or client
 * that predates it ignores it.
 */
export const TaskActivityEventSchema = z.object({
  taskId: TaskIdSchema,
  projectId: z.string().uuid(),
})
export type TaskActivityEvent = z.infer<typeof TaskActivityEventSchema>

/**
 * One of the recipient's own executor conversation leases was opened, used,
 * or ended. Published only on the holder's `user` scope — never a channel —
 * because a lease names a machine the rest of the room may not know about;
 * and ids only, so the client's refetch of `GET /api/executor-leases` stays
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
 * the title is refetched through `GET /api/threads/:threadId/conversation`,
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
])
export type DirectoryUpdatedEvent = z.infer<typeof DirectoryUpdatedEventSchema>
