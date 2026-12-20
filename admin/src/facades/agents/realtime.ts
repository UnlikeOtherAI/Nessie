import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentStatusResponse } from '@nessie/schemas'
import type { AgentRecord, PersonalAssistantStateResponse, ThreadMessageRecord } from '../../lib/api-client'
import { specialistTeamKeys } from '../specialist-teams/keys'
import { outcomeJobKeys } from '../outcome-jobs/keys'
import { agentCardKeys } from '../agent-cards/keys'
import { appConnectionRequestKeys } from '../app-connection-requests/keys'
import { invalidateAgentTodo, invalidateAgentTodosForRun } from '../agent-todos/realtime'
import { invalidateApprovalRealtime } from '../approvals/realtime'
import { knowledgeKeys } from '../knowledge/keys'
import { channelKeys } from '../channels/keys'
import { dashboardKeys } from '../dashboards/keys'
import { personalAssistantKeys } from '../personal-assistant/keys'
import { invalidateAfterProductUpdate } from '../integrations/deep-crm-events'
import { projectKeys } from '../projects/keys'
import { invalidateTaskActivity } from '../tasks/activity-realtime'
import { taskKeys } from '../tasks/keys'
import { invalidateTicketRuleReads } from '../ticket-work/realtime'
import { iterationKeys } from '../iterations/keys'
import { deletedMessageKeys, threadKeys } from '../threads/keys'
import {
  patchRootMessageReplyMeta,
  patchThreadMessageReplyMeta,
  type ThreadMessagePages,
} from '../threads/queries'
import { triggerKeys } from '../triggers/keys'
import { agentKeys } from './keys'
import { refreshAgentRecord } from './record-realtime'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  subscribeAgentActivity,
  type ActivityScope,
  type ActivitySubscription,
} from './activity-socket'
import {
  mergeAgentSnapshot,
  patchAgentStatusRecord,
  snapshotToRecords,
  type AgentActivityRealtimeState,
  type AgentRealtimeRecord,
  type RealtimeConnectionState,
  type WsServerMessage,
} from './realtime-snapshot'

/**
 * Agent, dashboard and thread liveness for one screen.
 *
 * The transport is the tab's single `/api/v1/messaging/activity` socket
 * (`activity-socket.ts`): this hook contributes its scope to the union that
 * connection subscribes to and applies what comes back to the query cache.
 */
export const useAgentRealtime = (input: {
  channelId?: string
  channelIds?: string[]
  dashboardIds?: string[]
  organizationId?: string
  threadId?: string
}): AgentActivityRealtimeState => {
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
  const { me, token } = useAuthSession()
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>('disconnected')
  const [records, setRecords] = useState<Record<string, AgentRealtimeRecord>>({})
  const threadIdRef = useRef(input.threadId)
  threadIdRef.current = input.threadId
  const userId = me?.user.id
  const organizationId = me?.context.organizationId
  const subscriptionChannelIds = useMemo(
    () =>
      Array.from(
        new Set(
          [input.channelId, ...(input.channelIds ?? [])].filter(
            (value): value is string => typeof value === 'string' && value.length > 0,
          ),
        ),
      ).sort(),
    [input.channelId, input.channelIds],
  )
  const subscriptionKey = subscriptionChannelIds.join(',')
  const subscriptionDashboardIds = useMemo(
    () => Array.from(new Set((input.dashboardIds ?? []).filter((id) => id.length > 0))).sort(),
    [input.dashboardIds],
  )
  const dashboardSubscriptionKey = subscriptionDashboardIds.join(',')

  const scope = useMemo<ActivityScope>(
    () => ({
      channelIds: subscriptionKey.split(',').filter((id) => id.length > 0),
      dashboardIds: dashboardSubscriptionKey.split(',').filter((id) => id.length > 0),
      organizationId: organizationId ?? '',
      userId,
    }),
    [dashboardSubscriptionKey, organizationId, subscriptionKey, userId],
  )
  const scopeRef = useRef(scope)
  scopeRef.current = scope

  const invalidateAgentCaches = useCallback((agentId: string) => {
    void queryClient.invalidateQueries({ queryKey: agentKeys.activity(agentId) })
    void queryClient.invalidateQueries({ queryKey: agentKeys.children(agentId) })
    void queryClient.invalidateQueries({ queryKey: agentKeys.messages(agentId) })
    void queryClient.invalidateQueries({ queryKey: agentKeys.status(agentId) })
  }, [queryClient])

  const handleServerMessage = useCallback((message: WsServerMessage) => {
    invalidateApprovalRealtime(queryClient, message)
    if (message.type === 'subscribed') {
      // Task updates carry invalidations and are not replayed after a disconnect.
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.presentedAll })
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
      // Reconnect re-reads OAuth results that arrived while this socket was away.
      void queryClient.invalidateQueries({ queryKey: appConnectionRequestKeys.all })
      if (threadIdRef.current) {
        void queryClient.invalidateQueries({ queryKey: agentCardKeys.waitingIn(threadIdRef.current) })
      }
      setRecords(snapshotToRecords(message.snapshot))
      queryClient.setQueryData<AgentRecord[] | undefined>(
        agentKeys.all,
        (current) => mergeAgentSnapshot(current, message.snapshot),
      )
      // Dashboard events are advisory invalidations rather than a replay log.
      // A successful re-subscription is therefore the resync boundary after a
      // dropped socket: fetch the authoritative, ACL-checked state before a
      // compact card or workspace can keep an out-of-date revision.
      const resyncDashboardIds = scopeRef.current.dashboardIds
      for (const dashboardId of resyncDashboardIds) {
        void queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(dashboardId) })
      }
      if (resyncDashboardIds.length > 0) {
        void queryClient.invalidateQueries({ queryKey: dashboardKeys.widgetDataAll })
      }
      return
    }

    if (message.type !== 'event') {
      return
    }

    if (message.event === 'agent.status') {
      setRecords((current) => ({
        ...current,
        [message.data.agentId]: {
          currentRunId: message.data.currentRunId,
          currentToolName: message.data.currentToolName,
          currentToolStartedAt: message.data.currentToolStartedAt,
          since: message.data.since,
          status: message.data.status,
        },
      }))
      queryClient.setQueryData<AgentRecord[] | undefined>(
        agentKeys.all,
        (current) =>
          patchAgentStatusRecord(current, {
            agentId: message.data.agentId,
            currentRunId: message.data.currentRunId,
            currentToolName: message.data.currentToolName,
            currentToolStartedAt: message.data.currentToolStartedAt,
            status: message.data.status,
            ts: message.ts,
          }),
      )
      queryClient.setQueryData<AgentStatusResponse | undefined>(
        agentKeys.status(message.data.agentId),
        (current) =>
          current
            ? {
                ...current,
                currentRunId: message.data.currentRunId,
                currentToolName: message.data.currentToolName,
                currentToolStartedAt: message.data.currentToolStartedAt,
                since: message.data.since,
                status: message.data.status,
              }
            : current,
      )
      return
    }

    if (message.event === 'agent.tool.start' || message.event === 'agent.tool.end') {
      invalidateAgentCaches(message.data.agentId)
      return
    }

    if (message.event === 'agent.spawned') {
      invalidateAgentCaches(message.data.parentId)
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      return
    }

    // A policy change can remove a capability that is mounted beside the
    // conversation. Re-read the entitled agent records before leaving that
    // stale doorway on another signed-in person's screen.
    if (message.event === 'agent.updated') {
      const assistant = queryClient.getQueryData<PersonalAssistantStateResponse | null>(personalAssistantKeys.all)
      if (assistant?.agent?.id === message.data.agentId) {
        void queryClient.invalidateQueries({ queryKey: personalAssistantKeys.all })
        return
      }
      void queryClient.invalidateQueries({ queryKey: agentKeys.retiredIdentities })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.spaces })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.rootNavigation })
      void queryClient.invalidateQueries({ queryKey: specialistTeamKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all,
        predicate: (query) => query.queryKey[1] === message.data.agentId && query.queryKey[2] !== 'detail',
      })
      void refreshAgentRecord(queryClient, apiClient, message.data.agentId, message.data).catch(() => {
        // A failed read stays stale; the ordinary detail retry/reconnect owns recovery.
      })
      return
    }

    if (message.event === 'run.updated') {
      void invalidateAgentTodosForRun(queryClient, message.data.agentId, message.data.status)
      void queryClient.invalidateQueries({ queryKey: specialistTeamKeys.all })
      void queryClient.invalidateQueries({ queryKey: outcomeJobKeys.all })
      invalidateAgentCaches(message.data.agentId)
      return
    }

    if (message.event === 'task.updated') {
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
      // The socket names no checklist content. Refetching the task and its
      // checklist preserves the REST entitlement check and lets an open
      // Checklist tab stay open while another writer changes a step.
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({
        queryKey: taskKeys.checklist(message.data.taskId),
      })
      // An open dialog reads `presented`, its own root: another writer's save
      // (a person, an agent, a sync) must reach it too — and so must an open
      // epic's, whose progress counts this ticket. The family, then: only the
      // dialogs on screen refetch.
      void queryClient.invalidateQueries({ queryKey: taskKeys.presentedAll })
      return
    }

    if (message.event === 'task.activity') {
      // Content-free (a task id, its project id, and the names of the parts
      // that changed), like `board.updated`. The refetch is the entitlement
      // check. Each part refreshes the reads that can hold it: the ticket's
      // own activity and, only for what a board card counts or lists
      // (comments, files, epic grouping), the project's lists. A frame
      // without `changes` (a writer on the previous build) refreshes every
      // part. `presented` is its own root, so it is named.
      invalidateTaskActivity(queryClient, message.data)
      return
    }

    if (message.event === 'agent.todo.updated') {
      // The event carries no title, step, or note. A to-do card can therefore
      // only repaint after its regular entitled API read succeeds.
      void invalidateAgentTodo(queryClient, message.data.agentId, message.data.todoId)
      return
    }

    // A conversation changed in an agent's lists: its title (the short name
    // the model gave it, or a rename), its first visible message from a
    // source, or what reports into it (a trigger created, edited, retired,
    // deleted or moved). Content-free: the header's record, the agent's
    // conversation lists (each conversation's sources among them) and its
    // trigger reads refetch through their own entitled reads.
    if (message.event === 'conversation.updated') {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: outcomeJobKeys.all })
      void queryClient.invalidateQueries({ queryKey: threadKeys.conversation(message.data.threadId) })
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(message.data.agentId) })
      // The Triggers tab: live triggers and their activity, and the Done list.
      void queryClient.invalidateQueries({ queryKey: agentKeys.triggers(message.data.agentId) })
      void queryClient.invalidateQueries({ queryKey: triggerKeys.agentDone(message.data.agentId) })
      // The Threads inbox names a conversation by its title too; a rename
      // moves no row across a page, so a refetch is enough.
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
      return
    }

    if (message.event === 'message.new' || message.event === 'message.reply' || message.event === 'card.updated'
      || message.event === 'message.updated' || message.event === 'message.disclosure.changed') {
      void queryClient.invalidateQueries({ queryKey: agentCardKeys.waitingIn(message.data.threadId) })
    }

    if (message.event === 'message.new') {
      if (message.data.agentId) invalidateAgentCaches(message.data.agentId)
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      if (message.data.threadId === threadIdRef.current) {
        void queryClient.invalidateQueries({
          queryKey: threadKeys.messages(message.data.threadId),
        })
      }
      return
    }

    if (message.event === 'dashboard.updated') {
      // The event deliberately contains only an id and monotonic revision.
      // Refetching is the ACL check and rejects stale/out-of-order payloads.
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(message.data.dashboardId) })
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.widgetDataAll })
      return
    }

    if (message.event === 'board.updated') {
      if (message.data.ticketRulesChanged) {
        void invalidateTicketRuleReads(queryClient, message.data)
        return
      }
      // Column/name changes must refresh the board shell as well as its cards.
      void queryClient.invalidateQueries({ queryKey: projectKeys.boards(message.data.projectId) })
      // Content-free by design: a project id and nothing else, on the
      // organisation scope. The refetch is the entitlement check, so a
      // project id reaching somebody who is not a member reveals nothing
      // they can read — the `dashboard.updated` reasoning.
      void queryClient.invalidateQueries({
        queryKey: taskKeys.forProject(message.data.projectId),
      })
      void queryClient.invalidateQueries({
        queryKey: projectKeys.sources(message.data.projectId),
      })
      // Label create, rename, recolour and delete publish this too, and so
      // does every change to a board's ticket types.
      void queryClient.invalidateQueries({
        queryKey: projectKeys.labels(message.data.projectId),
      })
      void queryClient.invalidateQueries({
        queryKey: projectKeys.types(message.data.projectId),
      })
      return
    }

    // A team's DeepCRM changed (tools re-read, turned on or off, its sync's
    // health moved). Content-free on the organisation lane, like
    // `board.updated`: an open Access tab or app page reads again, and that
    // read is the entitlement check.
    if (message.event === 'integration.product.updated') {
      invalidateAfterProductUpdate(queryClient, message.data)
      return
    }

    if (message.event === 'app.connection.updated') {
      void queryClient.invalidateQueries({
        queryKey: appConnectionRequestKeys.card(message.data.requestId),
      })
      return
    }

    if (message.event === 'card.updated') {
      void queryClient.invalidateQueries({
        queryKey: agentCardKeys.card(message.data.cardId),
      })
      return
    }


    // A message changed in place, or its disclosure grant changed. Both are
    // content-free events: refetching the open thread applies the current
    // reader entitlement without making a grant look like new activity.
    if (message.event === 'message.updated' || message.event === 'message.disclosure.changed') {
      if (message.data.threadId === threadIdRef.current) {
        void queryClient.invalidateQueries({
          queryKey: threadKeys.messages(message.data.threadId),
        })
      }
      return
    }

    // A message deleted, here or on another device: the thread's list and an open reply panel's root.
    if (message.event === 'message.deleted') {
      for (const queryKey of deletedMessageKeys(message.data.threadId, message.data.messageId)) {
        void queryClient.invalidateQueries({ queryKey })
      }
      return
    }

    // Reply threads (#233): a new reply or updated root summary refreshes
    // both the top-level feed (summary bars) and any open reply panel.
    if (message.event === 'message.reply' || message.event === 'message.reply.meta') {
      // This listener owns cache coherence independently of notification
      // preference. A muted user still needs their sidebar/app badge to move.
      if (message.event === 'message.reply') {
        void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      } else {
        queryClient.setQueryData<ThreadMessagePages>(
          threadKeys.messages(message.data.threadId),
          (pages) => patchThreadMessageReplyMeta(pages, message.data),
        )
        queryClient.setQueryData<{ message: ThreadMessageRecord }>(
          threadKeys.message(message.data.threadId, message.data.rootMessageId),
          (detail) => (detail
            ? { ...detail, message: patchRootMessageReplyMeta(detail.message, message.data) }
            : detail),
        )
      }
      void queryClient.invalidateQueries({
        queryKey: threadKeys.messages(message.data.threadId),
      })
      void queryClient.invalidateQueries({
        queryKey: threadKeys.repliesOf(message.data.threadId, message.data.rootMessageId),
      })
      return
    }
  }, [apiClient, invalidateAgentCaches, queryClient])

  // Read through a ref so a screen may rebuild its cache handler every render
  // without churning the shared socket's subscriber list.
  const handlerRef = useRef(handleServerMessage)
  handlerRef.current = handleServerMessage
  const subscriptionRef = useRef<ActivitySubscription | null>(null)

  useEffect(() => {
    if (!token || !organizationId) {
      setConnectionState('disconnected')
      setRecords({})
      return undefined
    }

    const subscription = subscribeAgentActivity(token, {
      onMessage: (message) => handlerRef.current(message),
      onState: setConnectionState,
      scope: scopeRef.current,
    })
    subscriptionRef.current = subscription

    return () => {
      subscriptionRef.current = null
      subscription.unsubscribe()
    }
  }, [organizationId, token])

  useEffect(() => {
    subscriptionRef.current?.setScope(scope)
  }, [scope])

  return {
    connectionState,
    records,
  }
}
