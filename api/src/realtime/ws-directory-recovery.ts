import { WsEventSchema } from '@nessie/schemas'
import type { RealtimeReplayPage } from '@nessie/runtime'
import type { WsConnection } from './notification-delivery.js'

/** Repair only directory references after a listener gap; other WS lanes keep their existing contract. */
export const createWsDirectoryRecovery = (input: {
  connections: Set<WsConnection>
  canReadTeam: (connection: WsConnection) => Promise<boolean>
  canReadEvent?: (connection: WsConnection, message: { event: string; data: unknown }) => Promise<boolean>
  invalidateDisplays: (organizationId: string) => Promise<void>
  readAfter: (scope: { organizationId: string; teamId: string; afterEventId: bigint }) => Promise<RealtimeReplayPage>
  onError?: (error: unknown) => void
}) => {
  const subscribed = (connection: WsConnection) => connection.scopes.some(scope => scope.kind === 'team'
    && scope.organizationId === connection.organizationId && scope.teamId === connection.teamId)
  const recover = async (connection: WsConnection): Promise<void> => {
    await connection.directoryReady
    if (!input.connections.has(connection) || !connection.teamId
      || connection.directoryRecovering || !subscribed(connection)) return
    connection.directoryRecovering = true
    connection.directoryPending = []
    const admitted = async (): Promise<boolean> => {
      if (!input.connections.has(connection) || !subscribed(connection)) return false
      if (!(await input.canReadTeam(connection))) {
        if (input.connections.delete(connection)) connection.close(1008, 'Team access ended')
        return false
      }
      return input.connections.has(connection) && subscribed(connection)
    }
    try {
      await input.invalidateDisplays(connection.organizationId)
      for (;;) {
        if (!(await admitted())) return
        const page = await input.readAfter({ organizationId: connection.organizationId,
          teamId: connection.teamId, afterEventId: connection.directoryEventId ?? 0n })
        if (!(await admitted())) return
        for (const event of page.events) {
          if (!subscribed(connection)) return
          if (event.id <= (connection.directoryEventId ?? 0n)) continue
          if (event.teamId !== connection.teamId || event.eventType !== 'directory.updated') {
            throw new Error('Directory replay audience mismatch')
          }
          const parsed = WsEventSchema.parse(event.payload)
          if (!input.canReadEvent || await input.canReadEvent(connection, parsed)) {
            connection.send(parsed)
          }
          connection.directoryEventId = event.id
        }
        if (!page.truncated) break
      }
      if (!(await admitted())) return
      const pending = connection.directoryPending.sort((left, right) => left.eventId < right.eventId ? -1 : 1)
      for (const event of pending) {
        if (event.eventId <= (connection.directoryEventId ?? 0n)) continue
        if (!input.canReadEvent || await input.canReadEvent(connection, event.message)) {
          connection.send(event.message)
        }
        connection.directoryEventId = event.eventId
      }
    } catch (error) {
      input.onError?.(error)
      input.connections.delete(connection)
      connection.close(1012, 'Directory recovery interrupted')
    } finally {
      connection.directoryPending = []
      connection.directoryRecovering = false
    }
  }
  return { recover, recoverAll: async () => {
    for (const connection of [...input.connections]) await recover(connection)
  } }
}
