import { useEffect } from 'react'
import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import type { PagedResponse } from '../pagination/usePagedList'
import type { ExecutorComputerRecord, ExecutorSessionChanged, ExecutorStatusChanged } from '@nessie/schemas'
import { subscribeAgentActivity } from '../agents/activity-socket'
import type { WsServerMessage } from '../agents/realtime-snapshot'
import type { DevTaskPage, DevTaskRow } from './dev-tasks'
import { devKeys } from '../dev/keys'
import { executorKeys } from './keys'
import { setExecutorLiveUpdates } from './live-updates'

export const patchExecutorStatus = <Record extends ExecutorComputerRecord>(
  current: Record, update: ExecutorStatusChanged,
): Record => {
  if (current.id !== update.executorId || current.updatedAt > update.updatedAt) return current
  return {
    ...current, status: update.status, updatedAt: update.updatedAt,
    lastSeenAt: update.lastSeenAt ?? undefined, statusDetail: update.statusDetail ?? undefined,
    // A frame from a server that predates the field leaves the pause as last read.
    ...(update.ownerPausedAt === undefined ? {} : { ownerPausedAt: update.ownerPausedAt ?? undefined }),
  }
}

/** One listed session brought up to what its computer just reported, unless the list already knows better. */
export const patchSessionRow = (row: DevTaskRow, change: ExecutorSessionChanged): DevTaskRow => {
  if (row.executorId !== change.executorId || row.sessionId !== change.sessionId) return row
  if (row.updatedAt > change.updatedAt) return row
  const next: DevTaskRow = { ...row, status: change.status, updatedAt: change.updatedAt }
  if (change.pending) next.pending = change.pending
  else delete next.pending
  return next
}

/**
 * A coding session changed on its computer: its status, or what it waits on
 * its owner for. Dev's column is patched in place so the row moves the moment
 * it happens; a session the column has not listed yet is read again, as is
 * the session's own page and the computer's session lists, which hold content
 * the event does not carry.
 */
export const applySessionChange = (queryClient: QueryClient, change: ExecutorSessionChanged): void => {
  if (change.transcriptOnly) {
    const queryKey = executorKeys.sessionTranscript(change.executorId, change.sessionId)
    void queryClient.invalidateQueries({ queryKey, exact: true })
    return
  }
  // Original source order cannot be reconstructed from a native status event.
  void queryClient.invalidateQueries({ queryKey: executorKeys.catalogs })
  let listed = false
  queryClient.setQueryData<InfiniteData<DevTaskPage>>(executorKeys.devTasks(), (data) => data ? {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      data: page.data.map((row) => {
        if (row.executorId !== change.executorId || row.sessionId !== change.sessionId) return row
        listed = true
        return patchSessionRow(row, change)
      }),
    })),
  } : data)
  if (!listed) void queryClient.invalidateQueries({ queryKey: executorKeys.devTasks() })
  void queryClient.invalidateQueries({ queryKey: executorKeys.sessionView(change.executorId, change.sessionId) })
  void queryClient.invalidateQueries({ queryKey: executorKeys.codingSessions(change.executorId) })
  void queryClient.invalidateQueries({ queryKey: executorKeys.hostSessions(change.executorId) })
  void queryClient.invalidateQueries({ queryKey: executorKeys.hostSessions() })
  void queryClient.invalidateQueries({ queryKey: executorKeys.runningSessions })
}

/**
 * One activity-socket message applied to the executor caches.
 *
 * Every handshake — the first, and each one after the socket reconnects or
 * its scope changes — re-reads everything executor-shaped. Presence and
 * `executor.session.changed` are live-only and never replayed, so this is how
 * a change made while the socket was down reaches Dev's column, an open
 * session page and every computer list.
 */
export const applyExecutorRealtimeMessage = (queryClient: QueryClient, message: WsServerMessage): void => {
  if (message.type === 'event' && message.event === 'executor.session.changed') {
    applySessionChange(queryClient, message.data)
    return
  }
  if (message.type === 'event' && message.event === 'executor.folder_sync') {
    void queryClient.invalidateQueries({ queryKey: executorKeys.folderSync(message.data.executorId) })
    void queryClient.invalidateQueries({ queryKey: executorKeys.folderSyncComputers })
    return
  }
  if (message.type === 'subscribed'
    || (message.type === 'event' && message.event === 'executor.inventory.changed')) {
    void queryClient.invalidateQueries({ queryKey: devKeys.all })
    // Live-only presence has no replay log. Re-read after every handshake to
    // recover disconnects and permission changes, including a removed assignment.
    void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    return
  }
  if (message.type !== 'event' || message.event !== 'executor.status.changed') return
  const update = message.data
  const current = queryClient.getQueryData<ExecutorComputerRecord[]>(executorKeys.all)
  if (current && !current.some((executor) => executor.id === update.executorId) && !update.removed) {
    void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    return
  }
  queryClient.setQueryData<ExecutorComputerRecord[]>(executorKeys.all, (records) => records
    ?.filter((record) => !(update.removed && record.id === update.executorId
      && record.updatedAt <= update.updatedAt))
    .map((record) => patchExecutorStatus(record, update)))
  queryClient.setQueriesData<PagedResponse<ExecutorComputerRecord[]>>(
    { queryKey: executorKeys.index }, (page) => page ? {
      ...page, data: page.data.filter((record) => !(update.removed && record.id === update.executorId
        && record.updatedAt <= update.updatedAt)).map((record) => patchExecutorStatus(record, update)),
    } : page,
  )
  if (update.removed) void queryClient.invalidateQueries({ queryKey: executorKeys.index })
  if (update.removed) {
    void queryClient.invalidateQueries({ queryKey: executorKeys.detail(update.executorId) })
  }
}

/**
 * One shell subscription updates the inventory and every mounted detail view.
 * With the reader's `userId` it also hears their own computers' folder sync
 * (`executor.folder_sync`, addressed to the owner alone), which re-reads the
 * computer's Sync tab and the Documents doorway, and every coding session they
 * may watch changing (`executor.session.changed`).
 */
export const subscribeExecutorRealtime = (
  queryClient: QueryClient, token: string, organizationId: string, userId?: string,
) =>
  subscribeAgentActivity(token, {
    scope: { channelIds: [], dashboardIds: [], organizationId, executorInventory: true, ...(userId ? { userId } : {}) },
    // Connected, the session lists stop re-reading on a short clock: changes
    // arrive as events instead.
    onState: (state) => setExecutorLiveUpdates(state === 'connected'),
    onMessage: (message) => applyExecutorRealtimeMessage(queryClient, message),
  })

export const useExecutorRealtime = (
  token: string | null, organizationId: string | undefined, userId?: string,
): void => {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!token || !organizationId) return
    const subscription = subscribeExecutorRealtime(queryClient, token, organizationId, userId)
    return () => {
      subscription.unsubscribe()
      setExecutorLiveUpdates(false)
    }
  }, [organizationId, queryClient, token, userId])
}
