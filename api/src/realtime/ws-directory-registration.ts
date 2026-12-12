import type { WsConnection } from './notification-delivery.js'

/** Register synchronously; a slow baseline query must not hide the socket from drain or live hints. */
export const initializeWsDirectoryCursor = (
  connection: WsConnection,
  connections: Set<WsConnection>,
  readCursor: (scope: { organizationId: string; teamId: string }) => Promise<bigint>,
): void => {
  const teamId = connection.teamId
  if (!teamId) return
  connection.directoryInitializing = true
  connection.directoryPending = []
  connection.directoryReady = Promise.resolve().then(() => readCursor({
    organizationId: connection.organizationId, teamId,
  })).then(cursor => {
    if (!connections.has(connection)) return
    // A change may commit after REST bootstrap while the cursor query is in flight.
    // Replay from before any reference captured during that interval.
    for (const pending of connection.directoryPending ?? []) {
      if (pending.eventId <= cursor) cursor = pending.eventId - 1n
    }
    connection.directoryEventId = cursor
  }).catch(() => {
    if (connections.delete(connection)) connection.close(1012, 'Directory initialization interrupted')
  }).finally(() => { connection.directoryInitializing = false })
}
