import type { MailAccountUpdatedEvent, MailSendSettledEvent } from './mail-events.js'
import type { BoardUpdatedEvent, DirectoryUpdatedEvent, PageOpenEvent, TaskActivityEvent } from './realtime-ws-payloads.js'
import type { WsEventName } from './realtime-ws.js'
import {
  type CommsContactsUpdatedEvent,
  type CommsOutboxUpdatedEvent,
  type CommsUpdatedEvent,
} from './comms-realtime.js'
import { type ExecutorSessionChanged, type ExecutorStatusChanged } from './executor-realtime.js'
import { type FolderSyncRealtimeUpdate } from '@nessie/executor-protocol/executor-folder-sync-person'
import { type AgentId, type ChannelId, type RunId, type TaskId, type ThreadId, type UserId } from '@nessie/executor-protocol/ids'
import { type AgentStatus, type RunStatus, type TaskStatus } from './lifecycle.js'
import { type IntegrationProductUpdatedEvent, type IntegrationRunUpdatedEvent } from './integration-run-events.js'
import { type TableChangedPayload } from './team-data/pointers.js'
import { type MessageRole } from '@nessie/executor-protocol/messaging'
import { type MessageReactionEvent } from './realtime-sse.js'

export type WsEventMap = {
  'comms.updated': CommsUpdatedEvent
  'comms.contacts.updated': CommsContactsUpdatedEvent
  'comms.outbox.updated': CommsOutboxUpdatedEvent
  'mail.changed': { accountId: string; source: 'mailbox' | 'gmail' | 'microsoft' }
  'mail.account.updated': MailAccountUpdatedEvent
  'mail.send.settled': MailSendSettledEvent
  'executor.status.changed': ExecutorStatusChanged
  'executor.inventory.changed': Record<string, never>
  'executor.session.changed': ExecutorSessionChanged
  'executor.folder_sync': FolderSyncRealtimeUpdate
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
  'appearance.updated': { source: 'preferences' | 'catalog' | 'organization' }
  'directory.updated': DirectoryUpdatedEvent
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
    silent?: true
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
    refreshReadState?: boolean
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
  'call.incoming': { callId: string; channelId: ChannelId; revision: number }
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
    revision: number
  }
  /** Content-free revision invalidation; the entitled REST read remains authoritative. */
  'dashboard.updated': { dashboardId: string; revision: number }
  /** Content-free: parts of a ticket changed, each naming the reads that can hold it. */
  'task.activity': TaskActivityEvent
  /** Content-free, and on the holder's user scope only: see the schema. */
  'executor.lease.changed': { leaseId: string; threadId: ThreadId }
  /** A board's columns, labels, types or ticket rules changed; a project id and a flag only. */
  'board.updated': BoardUpdatedEvent
  /** Content-free: a product integration run (a DeepWater research) changed. */
  'integration.run.updated': IntegrationRunUpdatedEvent
  /** Content-free: a team's product (DeepCRM's tools or sync state) changed. */
  'integration.product.updated': IntegrationProductUpdatedEvent
  'table.changed': TableChangedPayload
  /** A browser the person's computer presents opened; only its owner's sockets are addressed. */
  'kelpie.presentation': { clientId: string; threadId: string }
  /** An agent takes the person to a page they asked for; their own sockets only. */
  'page.open': PageOpenEvent
}

/**
 * `WsEventNameSchema` and `WsEventMap` are one list. This is `never` while every event name
 * has a payload here and no payload is for a name the enum lacks; `realtime.test.ts` refuses
 * to typecheck while it is not.
 */
export type WsEventNameDisagreement =
  | Exclude<WsEventName, keyof WsEventMap>
  | Exclude<keyof WsEventMap, WsEventName>
