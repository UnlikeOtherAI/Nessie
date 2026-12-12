import type { SseConnection, ThreadSseConnection, UserSseConnection, WsConnection } from './connection-types.js'
import type { DocumentSseConnection } from './document-lane.js'
import { createEntitlementGate } from './delivery-entitlements.js'

type Connection = SseConnection | WsConnection | DocumentSseConnection

/** Broadcasts close the exact login immediately. The durable check also covers a missed broadcast. */
export const createSseSessionLifetime = (
  threads: Set<ThreadSseConnection>,
  users: Set<UserSseConnection>,
  isActive?: (userId: string, sessionId: string) => Promise<boolean>,
  sockets: Set<WsConnection> = new Set(),
  documents: Set<DocumentSseConnection> = new Set(),
) => {
  const checks = new WeakMap<Connection, (id: string) => Promise<boolean>>()
  const close = (connection: Connection) => {
    if ('send' in connection) {
      if (sockets.delete(connection)) connection.close(4001, 'Authentication required')
      return
    }
    if (connection.kind === 'document') {
      if (documents.delete(connection)) connection.response.end?.()
      return
    }
    const removed = connection.kind === 'thread' ? threads.delete(connection) : users.delete(connection)
    if (!removed) return
    connection.pending = []
    connection.response.end?.()
  }
  const registered = (connection: Connection) => {
    if ('send' in connection) return sockets.has(connection)
    if (connection.kind === 'document') return documents.has(connection)
    return connection.kind === 'thread' ? threads.has(connection) : users.has(connection)
  }

  const admits = async (connection: Connection, fresh = false): Promise<boolean> => {
    if (!registered(connection)) return false
    if (!connection.sessionId) return true // Non-login callers have no login session to revoke.
    const owner = 'kind' in connection && connection.kind === 'thread' ? connection.viewer?.userId : connection.userId
    let check = checks.get(connection)
    if (fresh || !check) {
      check = createEntitlementGate(async (id: string) => Boolean(owner && isActive && await isActive(owner, id)))
      checks.set(connection, check)
    }
    try {
      if (await check(connection.sessionId)) return registered(connection)
    } catch {
      // End the connection so its reconnect runs normal request admission.
    }
    close(connection)
    return false
  }
  const revoke = (id: string) => {
    for (const connection of sockets) if (connection.sessionId === id) close(connection)
    for (const connection of documents) if (connection.sessionId === id) close(connection)
    for (const connection of threads) if (connection.sessionId === id) close(connection)
    for (const connection of users) if (connection.sessionId === id) close(connection)
  }
  return { admits, close, revoke }
}
