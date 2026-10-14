import { MailChangedEventSchema } from './mail-events.js'
import { CommsUpdatedEventSchema, type CommsUpdatedEvent } from './comms-realtime.js'
import { ExecutorStatusChangedSchema, type ExecutorStatusChanged } from './executor-realtime.js'
import { AppConnectionUpdatedEventSchema } from './app-connection-request.js'
import { z } from 'zod'

import {
  AgentIdSchema,
  ChannelIdSchema,
  OrganizationIdSchema,
  type AgentId,
  type ChannelId,
  type RunId,
  RunIdSchema,
  type TaskId,
  TaskIdSchema,
  TeamIdSchema,
  ThreadIdSchema,
  type ThreadId,
  type UserId,
  UserIdSchema,
} from './ids.js'
import {
  AgentStatusSchema,
  RunStatusSchema,
  TaskStatusSchema,
  type AgentStatus,
  type RunStatus,
  type TaskStatus,
} from './lifecycle.js'
import {
  IntegrationProductUpdatedEventSchema,
  IntegrationRunUpdatedEventSchema,
  type IntegrationProductUpdatedEvent,
  type IntegrationRunUpdatedEvent,
} from './integration-run-events.js'
import { MessageRoleSchema, type MessageRole } from './messaging.js'
import { MessageReactionEventSchema, type MessageReactionEvent } from './realtime-sse.js'
import { NonEmptyStringSchema, TimestampSchema } from './schema-primitives.js'

// WebSocket half of the realtime catalog: presence, agent activity, and message
// lifecycle/cache-invalidation events, plus the client/server envelope. Chat
// streaming belongs on SSE (see realtime-sse.ts). `message.reaction` rides both
// transports, so its schema is defined once on the SSE side and reused here.

export type WsEventMap = {
  'comms.updated': CommsUpdatedEvent
  'mail.changed': { accountId: string; source: 'mailbox' | 'gmail' | 'microsoft' }
  'executor.status.changed': ExecutorStatusChanged
  'executor.inventory.changed': Record<string, never>
  'agent.status': {
    agentId: AgentId
    status: AgentStatus
    since: string
    currentRunId?: RunId
    currentToolName?: string
    currentToolStartedAt?: string
  }
  'agent.tool.start':
    | {
        agentId: AgentId
        runId: RunId
        toolName: string
        inputSummary: string
      }
    | {
        agentId: AgentId
        runId: RunId
        /** The tool input was derived from sources this channel cannot all read. */
        restricted: true
      }
  'agent.tool.end': {
    agentId: AgentId
    runId: RunId
    toolName: string
    durationMs: number
    success: boolean
  }
  'agent.spawned': { parentId: AgentId; childId: AgentId; taskId: TaskId }
  /**
   * Cache invalidation for a change to the agent record itself. Emitted on a
   * stewardship transfer, which alters *who can see the agent at all* — without
   * it a newly-owned agent stays invisible to its new steward until an
   * incidental refetch.
   */
  'agent.updated': { agentId: AgentId }
  /** Id-only cache invalidation: to-do content is always fetched through ACL. */
  'agent.todo.updated': { agentId: AgentId; todoId: string }
  'run.updated': { runId: RunId; agentId: AgentId; status: RunStatus }
  'task.updated': { taskId: TaskId; status: TaskStatus }
  'approval.needed': {
    taskId: TaskId
    approvalId: string
    agentId: AgentId
    action: string
    reason: string
  }
  /**
   * An interactive card reached a terminal state. Content-free by
   * construction — ids and status only — because WS scopes are channel-wide
   * and no read-side predicate can close a wire leak.
   */
  'card.updated': {
    cardId: string
    messageId: string
    threadId: ThreadId
    status: 'resolved' | 'expired' | 'cancelled'
  }
  /** Id-only invalidation; the authenticated presenter resolves current state. */
  'app.connection.updated': { requestId: string }
  'approval.resolved': {
    approvalId: string
    taskId: TaskId
    /**
     * Absent for an approval a paired MCP credential opened — there is no
     * `Agent` row behind one. Optional rather than a placeholder id: the sole
     * consumer invalidates a query and reads no field of this payload, so an
     * older build during a swap is unaffected, while a manufactured agent id
     * would be a lie any future reader would believe.
     */
    agentId?: AgentId
    outcome: 'approved' | 'rejected' | 'expired'
    resolverId?: string
    resolvedAt: string
  }
  'message.new': {
    agentId?: AgentId
    authorUserId?: UserId
    channelId?: ChannelId
    messageId: string
    role: MessageRole
    // Absent exactly when `restricted` is set — see `MessageNewEventSchema`.
    contentPreview?: string
    restricted?: true
    threadId: ThreadId
  }
  // sp-messaging slice: message lifecycle events
  'message.updated': {
    messageId: string
    threadId: ThreadId
    contentPreview?: string
    restricted?: true
    editedAt: string
  }
  /** A one-reply disclosure grant changed; readers refetch through the ACL. */
  'message.disclosure.changed': {
    messageId: string
    threadId: ThreadId
  }
  'message.deleted': {
    messageId: string
    threadId: ThreadId
    deletedAt: string
  }
  'message.reaction': MessageReactionEvent
  // Message-level reply threads (#233): additive kinds so older clients
  // degrade by ignoring them.
  'message.reply': {
    agentId?: AgentId
    authorUserId?: UserId
    channelId?: ChannelId
    messageId: string
    rootMessageId: string
    role: MessageRole
    // Absent exactly when `restricted` is set — see `MessageReplyEventSchema`.
    contentPreview?: string
    restricted?: true
    threadId: ThreadId
  }
  'message.reply.meta': {
    channelId?: ChannelId
    threadId: ThreadId
    rootMessageId: string
    replyCount: number
    lastReplyAt?: string
    replyParticipantIds: string[]
  }
  'thread.read': {
    rootMessageId?: string
    threadId: ThreadId
  }
  /** Content-free: a conversation's title changed (`ConversationUpdatedEventSchema`). */
  'conversation.updated': { agentId: AgentId; channelId: ChannelId; threadId: ThreadId }
  'agent.iteration': {
    agentId: string
    iteration: number
    runId: string
  }
  // User alerts (#246): per-recipient events ride the channel scope of the
  // recipient's accessible channel; clients filter on `userId`.
  'alert.created': {
    userId: UserId
    isAnnouncement?: boolean
    // `knowledge_shared` is the reader side of a person-to-person document
    // share: parseable one deploy before the writer is enabled, because a
    // replica on the previous build would refuse a kind it does not know.
    kind: 'mention' | 'task_assigned' | 'knowledge_published' | 'knowledge_shared'
    messageId?: string
    threadId?: ThreadId
    channelId?: ChannelId
    actorUserId?: UserId
    actorAgentId?: AgentId
    createdAt: string
  }
  'alert.read': {
    userId: UserId
    alertIds: string[]
    channelId?: ChannelId
    readAt: string
  }
  'call.incoming': {
    callId: string
    channelId: ChannelId
    channelName: string
    caller: { id: UserId; displayName: string; avatarUrl: string | null }
    meetingUri: string
    expiresAt: string
    revision: number
  }
  'call.invite.updated': {
    callId: string
    userId: UserId
    state: 'ringing' | 'accepted' | 'declined' | 'missed' | 'cancelled'
    revision: number
  }
  'call.updated': {
    callId: string
    channelId: ChannelId
    status: 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'cancelled'
    meetingUri: string | null
    revision: number
  }
  /** Content-free revision invalidation; the entitled REST read remains authoritative. */
  'dashboard.updated': { dashboardId: string; revision: number }
  /** Content-free: a ticket's comments, attachments or labels changed. */
  'task.activity': { taskId: TaskId; projectId: string }
  /** Content-free, and on the holder's user scope only: see the schema. */
  'executor.lease.changed': { leaseId: string; threadId: ThreadId }
  /** Content-free: a product integration run (a DeepWater research) changed. */
  'integration.run.updated': IntegrationRunUpdatedEvent
  /** Content-free: a team's product (DeepCRM's tools or sync state) changed. */
  'integration.product.updated': IntegrationProductUpdatedEvent
}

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
export const CallIncomingEventSchema = z.object({
  callId: z.string().uuid(),
  channelId: ChannelIdSchema,
  channelName: z.string(),
  caller: z.object({
    id: UserIdSchema,
    displayName: z.string(),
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
  meetingUri: z.string().url().nullable(),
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

export const WsEventNameSchema = z.enum([
  'comms.updated',
  'mail.changed',
  'agent.status',
  'agent.tool.start',
  'agent.tool.end',
  'agent.spawned',
  'agent.updated',
  'agent.todo.updated',
  'run.updated',
  'task.updated',
  'approval.needed',
  'approval.resolved',
  'card.updated',
  'app.connection.updated',
  'message.new',
  'message.updated',
  'message.disclosure.changed',
  'message.deleted',
  'message.reaction',
  'message.reply',
  'message.reply.meta',
  'thread.read',
  'conversation.updated',
  'agent.iteration',
  'alert.created',
  'alert.read',
  'call.incoming',
  'call.invite.updated',
  'call.updated',
  'dashboard.updated',
  'board.updated',
  'task.activity',
  'executor.lease.changed',
  'executor.status.changed',
  'executor.inventory.changed',
  'integration.run.updated',
  'integration.product.updated',
])

export const WsScopeSchema = z.union([
  z.object({ kind: z.literal('executor_inventory'), organizationId: OrganizationIdSchema }),
  z.object({
    kind: z.literal('organization'),
    organizationId: OrganizationIdSchema,
  }),
  z.object({
    kind: z.literal('channel'),
    channelId: ChannelIdSchema,
  }),
  z.object({
    kind: z.literal('agent'),
    agentId: AgentIdSchema,
  }),
  z.object({
    kind: z.literal('user'),
    organizationId: OrganizationIdSchema,
    userId: UserIdSchema,
  }),
  z.object({
    kind: z.literal('dashboard'),
    dashboardId: z.string().uuid(),
  }),
  // One team's content (tickets, boards) that has no channel to gate it. A
  // connection holds only its own session's team scope: subscribing to the
  // organisation scope adds it, and no other team's is ever authorised.
  z.object({
    kind: z.literal('team'),
    organizationId: OrganizationIdSchema,
    teamId: TeamIdSchema,
  }),
])
export type WsScope = z.infer<typeof WsScopeSchema>

export const WsSubscribeSchema = z.object({
  type: z.literal('subscribe'),
  scopes: z.array(WsScopeSchema),
})
export type WsSubscribe = z.infer<typeof WsSubscribeSchema>

export const WsSetSubscriptionsSchema = z.object({
  type: z.literal('set_subscriptions'),
  scopes: z.array(WsScopeSchema),
})
export type WsSetSubscriptions = z.infer<typeof WsSetSubscriptionsSchema>

export const WsUnsubscribeSchema = z.object({
  type: z.literal('unsubscribe'),
  scopes: z.array(WsScopeSchema),
})
export type WsUnsubscribe = z.infer<typeof WsUnsubscribeSchema>

export const WsPingSchema = z.object({
  type: z.literal('ping'),
})
export type WsPing = z.infer<typeof WsPingSchema>

export const WsPongSchema = z.object({
  type: z.literal('pong'),
  ts: TimestampSchema,
})
export type WsPong = z.infer<typeof WsPongSchema>

export const WsErrorSchema = z.object({
  type: z.literal('error'),
  code: NonEmptyStringSchema,
  message: NonEmptyStringSchema,
})
export type WsError = z.infer<typeof WsErrorSchema>

export const WsSnapshotAgentSchema = z.object({
  agentId: AgentIdSchema,
  status: AgentStatusSchema,
  since: TimestampSchema,
  currentRunId: RunIdSchema.optional(),
  currentToolName: z.string().optional(),
  currentToolStartedAt: TimestampSchema.optional(),
})
export const WsSnapshotSchema = z.object({
  agents: z.array(WsSnapshotAgentSchema),
})
export type WsSnapshot = z.infer<typeof WsSnapshotSchema>

export const WsSubscribedSchema = z.object({
  type: z.literal('subscribed'),
  scopes: z.array(WsScopeSchema),
  snapshot: WsSnapshotSchema,
})
export type WsSubscribed = z.infer<typeof WsSubscribedSchema>

export const WsEventSchema = z.union([
  z.object({ type: z.literal('event'), event: z.literal('comms.updated'),
    data: CommsUpdatedEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('mail.changed'),
    data: MailChangedEventSchema, ts: TimestampSchema }),
  z.object({
    type: z.literal('event'), event: z.literal('executor.status.changed'),
    data: ExecutorStatusChangedSchema, ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'), event: z.literal('executor.inventory.changed'),
    data: z.object({}).strict(), ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.status'),
    data: AgentStatusEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.tool.start'),
    data: AgentToolStartEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.tool.end'),
    data: AgentToolEndEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.spawned'),
    data: AgentSpawnedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.updated'),
    data: AgentUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('run.updated'),
    data: RunUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.todo.updated'),
    data: AgentTodoUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('task.updated'),
    data: TaskUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('approval.needed'),
    data: ApprovalNeededEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('approval.resolved'),
    data: ApprovalResolvedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('card.updated'),
    data: CardUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('app.connection.updated'),
    data: AppConnectionUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.new'),
    data: MessageNewEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.updated'),
    data: MessageUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.disclosure.changed'),
    data: MessageDisclosureChangedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.deleted'),
    data: MessageDeletedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.reaction'),
    data: MessageReactionEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.reply'),
    data: MessageReplyEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('message.reply.meta'),
    data: MessageReplyMetaEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('thread.read'),
    data: ThreadReadEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('conversation.updated'),
    data: ConversationUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('agent.iteration'),
    data: z.object({
      agentId: z.string(),
      iteration: z.number().int().positive(),
      runId: z.string(),
    }),
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('alert.created'),
    data: AlertCreatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('alert.read'),
    data: AlertReadEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('call.incoming'),
    data: CallIncomingEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('call.invite.updated'),
    data: CallInviteUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('call.updated'),
    data: CallUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('dashboard.updated'),
    data: DashboardUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('board.updated'),
    data: BoardUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('task.activity'),
    data: TaskActivityEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('executor.lease.changed'),
    data: ExecutorLeaseChangedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('integration.run.updated'),
    data: IntegrationRunUpdatedEventSchema,
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('integration.product.updated'),
    data: IntegrationProductUpdatedEventSchema,
    ts: TimestampSchema,
  }),
])

export const WsClientMessageSchema = z.union([
  WsSubscribeSchema,
  WsSetSubscriptionsSchema,
  WsUnsubscribeSchema,
  WsPingSchema,
])
export const WsServerMessageSchema = z.union([
  WsSubscribedSchema,
  WsEventSchema,
  WsPongSchema,
  WsErrorSchema,
])
