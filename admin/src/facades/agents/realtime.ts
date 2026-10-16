import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentStatusResponse } from '@nessie/schemas'
import type { AgentRecord } from '../../lib/api-client'
import { specialistTeamKeys } from '../specialist-teams/keys'
import { outcomeJobKeys } from '../outcome-jobs/keys'
import { agentCardKeys } from '../agent-cards/keys'
import { appConnectionRequestKeys } from '../app-connection-requests/keys'
import { invalidateAgentTodo, invalidateAgentTodosForRun } from '../agent-todos/realtime'
import { invalidateApprovalRealtime } from '../approvals/realtime'
import { channelKeys } from '../channels/keys'
import { dashboardKeys } from '../dashboards/keys'
import { invalidateAfterProductUpdate } from '../integrations/deep-crm-events'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'
import { threadKeys } from '../threads/keys'
import { agentKeys } from './keys'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { refreshThreadMessage } from '../threads/message-updates'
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

// The transport fans the same parsed frame out to every legitimate subscriber.
// Keep local liveness per subscriber, but apply its cache effects once per client.
// Weak receipts live only as long as that actual broadcast, not as event history.
const cacheReceipts = new WeakMap<QueryClient, WeakMap<WsServerMessage, Set<string>>>()
const claimCacheEffect = (client: QueryClient, message: WsServerMessage, effect = 'shared'): boolean => {
  let messages = cacheReceipts.get(client)
  if (!messages) { messages = new WeakMap(); cacheReceipts.set(client, messages) }
  let effects = messages.get(message)
  if (!effects) { effects = new Set(); messages.set(message, effects) }
  if (effects.has(effect)) return false
  effects.add(effect)
  return true
}

/**
 * Agent, dashboard and thread liveness for one screen.
 *
 * The transport is the tab's single `/api/activity` socket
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
  const contentContext = useTeamContentContext()
  const { me, token } = useAuthSession()
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>('disconnected')
  const [records, setRecords] = useState<Record<string, AgentRealtimeRecord>>({})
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
    if (message.type === 'subscribed') {
      setRecords(snapshotToRecords(message.snapshot))
      // Each subscriber still contributes its own dashboard scope. Repeated ids
      // share a cache effect; a later subscriber's different id must not be lost.
      for (const dashboardId of scopeRef.current.dashboardIds) {
        if (claimCacheEffect(queryClient, message, `dashboard:${dashboardId}`)) {
          void queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(dashboardId) })
        }
      }
      if (scopeRef.current.dashboardIds.length > 0 && claimCacheEffect(queryClient, message, 'widgets')) {
        void queryClient.invalidateQueries({ queryKey: dashboardKeys.widgetDataAll })
      }
    }
    if (message.type === 'event' && message.event === 'agent.status') {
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
    }
    if (!claimCacheEffect(queryClient, message)) return
    invalidateApprovalRealtime(queryClient, message)
    if (message.type === 'subscribed') {
      // Reconnect re-reads OAuth results that arrived while this socket was away.
      void queryClient.invalidateQueries({ queryKey: appConnectionRequestKeys.all })
      queryClient.setQueryData<AgentRecord[] | undefined>(
        agentKeys.directory,
        (current) => mergeAgentSnapshot(current, message.snapshot),
      )
      return
    }

    if (message.type !== 'event') {
      return
    }

    if (message.event === 'agent.status') {
      queryClient.setQueryData<AgentRecord[] | undefined>(
        agentKeys.directory,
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
      void queryClient.invalidateQueries({ queryKey: specialistTeamKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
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
      // Content-free (a task id and its project id), like `board.updated`: a
      // comment, file, checklist or epic grouping changed on this ticket. The refetch is the
      // entitlement check. `presented` is its own root, so it is named; the
      // board lists carry the card counts and refresh by project.
      void queryClient.invalidateQueries({ queryKey: taskKeys.checklist(message.data.taskId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.epicTickets(message.data.taskId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.comments(message.data.taskId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.attachments(message.data.taskId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.presented(message.data.taskId) })
      void queryClient.invalidateQueries({
        queryKey: taskKeys.forProject(message.data.projectId),
      })
      return
    }

    if (message.event === 'agent.todo.updated') {
      // The event carries no title, step, or note. A to-do card can therefore
      // only repaint after its regular entitled API read succeeds.
      void invalidateAgentTodo(queryClient, message.data.agentId, message.data.todoId)
      return
    }

    // A conversation's title changed — the short name the model gave it, or a
    // rename elsewhere. Content-free: the header's record and the agent's
    // lists refetch it through their own entitled reads.
    if (message.event === 'conversation.updated') {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: outcomeJobKeys.all })
    }
    if (message.event === 'conversation.updated') {
      void queryClient.invalidateQueries({ queryKey: threadKeys.conversation(message.data.threadId) })
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(message.data.agentId) })
      // The Threads inbox names a conversation by its title too; a rename
      // moves no row across a page, so a refetch is enough.
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
      return
    }

    if (message.event === 'message.new') {
      if (message.data.agentId) {
        invalidateAgentCaches(message.data.agentId)
      }
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      // Cache ownership cannot depend on whichever scoped subscriber runs first.
      void queryClient.invalidateQueries({ queryKey: threadKeys.messages(message.data.threadId) })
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

    // A card reached a terminal state. Only the card's own query is invalidated:
    // the press also wrote a reply, which refreshes the thread through
    // `message.reply` like any other message.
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


    // These ids name one changed row, never content or an entitlement. Fetch
    // its canonical record and patch loaded pages where it already stands.
    if (message.event === 'message.updated' || message.event === 'message.disclosure.changed'
      || message.event === 'message.deleted') {
      void refreshThreadMessage(queryClient, apiClient, message.data.threadId, message.data.messageId,
        () => isCurrentTeamContent(contentContext))
      return
    }

    // Reply threads (#233): a new reply or updated root summary refreshes
    // both the top-level feed (summary bars) and any open reply panel.
    if (message.event === 'message.reply' || message.event === 'message.reply.meta') {
      // This listener owns cache coherence independently of notification
      // preference. A muted user still needs their sidebar/app badge to move.
      if (message.event === 'message.reply') {
        void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      }
      void queryClient.invalidateQueries({
        queryKey: threadKeys.messages(message.data.threadId),
      })
      void queryClient.invalidateQueries({
        queryKey: threadKeys.repliesOf(message.data.threadId, message.data.rootMessageId),
      })
      return
    }
  }, [apiClient, contentContext, invalidateAgentCaches, queryClient])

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
