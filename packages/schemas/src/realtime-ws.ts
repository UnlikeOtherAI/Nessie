import {
  MailAccountUpdatedEventSchema,
  MailChangedEventSchema,
  MailSendSettledEventSchema,
} from './mail-events.js'
import {
  CommsContactsUpdatedEventSchema,
  CommsOutboxUpdatedEventSchema,
  CommsUpdatedEventSchema,
} from './comms-realtime.js'
import { ExecutorSessionChangedSchema, ExecutorStatusChangedSchema } from './executor-realtime.js'
import { FolderSyncRealtimeUpdateSchema } from '@nessie/executor-protocol/executor-folder-sync-person'
import { AppConnectionUpdatedEventSchema } from './app-connection-request.js'
import { TableChangedPayloadSchema } from './team-data/pointers.js'
import { z } from 'zod'
import { AgentIdSchema, ChannelIdSchema, OrganizationIdSchema, RunIdSchema, TeamIdSchema,
  UserIdSchema } from '@nessie/executor-protocol/ids'
import { AgentStatusSchema } from './lifecycle.js'
import { IntegrationProductUpdatedEventSchema, IntegrationRunUpdatedEventSchema } from './integration-run-events.js'
import { MessageReactionEventSchema } from './realtime-sse.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

import { AgentStatusEventSchema, AgentToolStartEventSchema, AgentToolEndEventSchema,
  AgentSpawnedEventSchema, AgentUpdatedEventSchema, RunUpdatedEventSchema,
  AgentTodoUpdatedEventSchema, TaskUpdatedEventSchema, ApprovalNeededEventSchema,
  MessageNewEventSchema, MessageUpdatedEventSchema, MessageDisclosureChangedEventSchema,
  MessageDeletedEventSchema, MessageReplyEventSchema, MessageReplyMetaEventSchema,
  ThreadReadEventSchema, ApprovalResolvedEventSchema, CardUpdatedEventSchema,
  AlertCreatedEventSchema, AlertReadEventSchema, CallIncomingSignalSchema,
  CallInviteUpdatedEventSchema, CallUpdatedEventSchema, DashboardUpdatedEventSchema,
  BoardUpdatedEventSchema, TaskActivityEventSchema, ExecutorLeaseChangedEventSchema,
  ConversationUpdatedEventSchema, DirectoryUpdatedEventSchema, PageOpenEventSchema } from './realtime-ws-payloads.js'
export * from './realtime-ws-payloads.js'
export type { WsEventMap, WsEventNameDisagreement } from './realtime-ws-event-map.js'

/**
 * Every event name the wire carries, one entry per envelope in `WsEventSchema`.
 * `realtime.test.ts` holds the three lists to the same set of names: this
 * enum, the envelopes and the typed `WsEventMap`.
 */
export const WsEventNameSchema = z.enum([
  'kelpie.presentation',
  'page.open',
  'comms.updated',
  'comms.contacts.updated',
  'comms.outbox.updated',
  'mail.changed',
  'mail.account.updated',
  'mail.send.settled',
  'agent.status',
  'agent.tool.start',
  'agent.tool.end',
  'agent.spawned',
  'agent.updated',
  'directory.updated',
  'appearance.updated',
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
  'executor.session.changed',
  'executor.folder_sync',
  'integration.run.updated',
  'integration.product.updated',
  'table.changed',
])
export type WsEventName = z.infer<typeof WsEventNameSchema>

export const WsScopeSchema = z.union([
  // Publish-only session routing: older replicas cannot match it to a socket.
  // A current replica still admits the recipient's own human/session authority.
  z.object({ kind: z.literal('executor_session'), organizationId: OrganizationIdSchema,
    teamId: TeamIdSchema, userId: UserIdSchema }),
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
    /** Optional conjunction: this owner while standing inside this team. */
    teamId: TeamIdSchema.optional(),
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

export const MAX_WS_SCOPES_PER_FRAME = 100

export const WsSubscribeSchema = z.object({
  type: z.literal('subscribe'),
  scopes: z.array(WsScopeSchema).max(MAX_WS_SCOPES_PER_FRAME),
})
export type WsSubscribe = z.infer<typeof WsSubscribeSchema>

export const WsSetSubscriptionsSchema = z.object({
  type: z.literal('set_subscriptions'),
  scopes: z.array(WsScopeSchema).max(MAX_WS_SCOPES_PER_FRAME),
})
export type WsSetSubscriptions = z.infer<typeof WsSetSubscriptionsSchema>

export const WsUnsubscribeSchema = z.object({
  type: z.literal('unsubscribe'),
  scopes: z.array(WsScopeSchema).max(MAX_WS_SCOPES_PER_FRAME),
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
  z.object({ type: z.literal('event'), event: z.literal('kelpie.presentation'),
    data: z.object({ clientId: z.string().uuid(), threadId: z.string().uuid() }).strict(), ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('page.open'), data: PageOpenEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('comms.updated'),
    data: CommsUpdatedEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('comms.contacts.updated'),
    data: CommsContactsUpdatedEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('comms.outbox.updated'),
    data: CommsOutboxUpdatedEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('mail.changed'),
    data: MailChangedEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('mail.account.updated'),
    data: MailAccountUpdatedEventSchema, ts: TimestampSchema }),
  z.object({ type: z.literal('event'), event: z.literal('mail.send.settled'),
    data: MailSendSettledEventSchema, ts: TimestampSchema }),
  z.object({
    type: z.literal('event'), event: z.literal('executor.status.changed'),
    data: ExecutorStatusChangedSchema, ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'), event: z.literal('executor.inventory.changed'),
    data: z.object({}).strict(), ts: TimestampSchema,
  }),
  // A coding session's status or wait changed; only people who may watch it are addressed.
  z.object({
    type: z.literal('event'), event: z.literal('executor.session.changed'),
    data: ExecutorSessionChangedSchema, ts: TimestampSchema,
  }),
  // A computer's folder sync changed; only its owner's sockets are addressed.
  z.object({
    type: z.literal('event'), event: z.literal('executor.folder_sync'),
    data: FolderSyncRealtimeUpdateSchema, ts: TimestampSchema,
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
    event: z.literal('appearance.updated'),
    data: z.object({ source: z.enum(['preferences', 'catalog', 'organization']) }),
    ts: TimestampSchema,
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('directory.updated'),
    data: DirectoryUpdatedEventSchema,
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
    data: CallIncomingSignalSchema,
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
  // A table's rows or columns changed, on the team scope. Content-free: an open grid refetches.
  z.object({ type: z.literal('event'), event: z.literal('table.changed'), data: TableChangedPayloadSchema,
    ts: TimestampSchema }),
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
