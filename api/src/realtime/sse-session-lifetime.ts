import type { SseConnection, ThreadSseConnection, UserSseConnection } from './connection-types.js'
import { createEntitlementGate } from './delivery-entitlements.js'

/** Broadcasts close the exact login immediately. The durable check also covers a missed broadcast. */
export const createSseSessionLifetime = (
  threads: Set<ThreadSseConnection>,
  users: Set<UserSseConnection>,
  isActive?: (userId: string, sessionId: string) => Promise<boolean>,
) => {
  const checks = new WeakMap<SseConnection, (id: string) => Promise<boolean>>()
  const close = (connection: SseConnection) => {
    const removed = connection.kind === 'thread' ? threads.delete(connection) : users.delete(connection)
    if (!removed) return
    connection.pending = []
    connection.response.end?.()
  }
  const registered = (connection: SseConnection) => connection.kind === 'thread'
    ? threads.has(connection) : users.has(connection)

  const admits = async (connection: SseConnection, fresh = false): Promise<boolean> => {
    if (!registered(connection)) return false
    if (!connection.sessionId) return true // Non-login callers have no login session to revoke.
    const owner = connection.kind === 'thread' ? connection.viewer?.userId : connection.userId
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
    for (const connection of threads) if (connection.sessionId === id) close(connection)
    for (const connection of users) if (connection.sessionId === id) close(connection)
  }
  return { admits, close, revoke }
}
