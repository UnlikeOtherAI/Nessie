import type { createConnectionAuthorization } from './connection-authorization.js'
import type { PgRealtimeTransport } from '@nessie/runtime'

import {
  formatRealtimeGapEvent,
  formatSseEvent,
  formatUserSseEvent,
  type ThreadSseConnection,
  type UserSseConnection,
} from './notification-delivery.js'
import { defaultFanOutLogger, type RealtimeFanOutLogger } from './watermark.js'

/**
 * Reading a registered connection up to the head of the log, from its own
 * watermark.
 *
 * Split out of `hub.ts` because it is now run from two places rather than one.
 * A connection is hydrated when it is first registered, and again whenever the
 * replica's LISTEN connection comes back after a drop (horizontal-scaling
 * invariant 9, audit 2.2) — the two must read the same rows, apply the same
 * live-only exclusions and move the same watermarks, or a recovered connection
 * would be repaired differently from a fresh one.
 */

// stream.start, stream.reasoning, stream.thinking.* (tool, status, message),
// stream.delta and stream.document.delta are live-only — don't replay from backlog. A
// reconnecting client missed the live stream; the final message is already in
// the messages table, an in-flight run's thought log is re-fetched over REST
// (GET /api/threads/:threadId/runs/:runId/thinking) and a composing document
// over GET /api/threads/:threadId/document-streams/:sessionId. Replaying live
// chunks would show a zombie pending message, orphaned reasoning, or duplicated
// document text until the terminator arrives. The document start/meta/done/
// error/target events deliberately stay replayable, like stream.done: a
// reconnect must still learn a session began or ended.
const LIVE_ONLY_THREAD_EVENTS = new Set([
  'stream.start',
  'stream.reasoning',
  'stream.thinking.tool',
  'stream.thinking.status',
  'stream.thinking.message',
  'stream.delta',
  'stream.document.delta',
])

export const createConnectionHydration = (input: {
  logger?: RealtimeFanOutLogger
  authorization: Pick<ReturnType<typeof createConnectionAuthorization>,
    'threadConnectionStillEntitled' | 'userConnectionStillEntitled' | 'canDeliverUserEvent'>
  threadSseConnections: Set<ThreadSseConnection>
  transport: Pick<PgRealtimeTransport, 'listRealtimeEventsAfter' | 'listThreadEvents'>
  userSseConnections: Set<UserSseConnection>
}) => {
  const logger = input.logger ?? defaultFanOutLogger
  const gate = input.authorization
  const close = (connection: ThreadSseConnection | UserSseConnection): void => {
    connection.pending = []
    connection.hydrating = false
    if (connection.kind === 'thread') input.threadSseConnections.delete(connection)
    else input.userSseConnections.delete(connection)
    connection.response.end?.()
  }
  const threadEntitled = async (connection: ThreadSseConnection): Promise<boolean> => {
    if (await gate.threadConnectionStillEntitled(connection)) return true
    close(connection)
    return false
  }
  const userEntitled = async (connection: UserSseConnection): Promise<boolean> => {
    if (await gate.userConnectionStillEntitled(connection)) return true
    close(connection)
    return false
  }

  // Buffered events retain their original audience. A permission may have
  // expired while the backlog read was in flight, including on its error path.
  const finishThreadHydration = async (connection: ThreadSseConnection): Promise<void> => {
    while (connection.pending.length > 0) {
      const batch = connection.pending
      connection.pending = []
      batch.sort((left, right) => left.sequence - right.sequence)
      for (const event of batch) {
        if (event.sequence <= connection.lastSequence) continue
        if (!await threadEntitled(connection)) return
        connection.response.write(formatSseEvent(event))
        connection.lastSequence = event.sequence
      }
    }
    connection.hydrating = false
  }
  const finishUserHydration = async (connection: UserSseConnection): Promise<void> => {
    while (connection.pending.length > 0) {
      const batch = connection.pending
      connection.pending = []
      batch.sort((left, right) => left.id < right.id ? -1 : 1)
      for (const event of batch) {
        if (event.id <= connection.lastEventId) continue
        if (!await userEntitled(connection)) return
        if (await gate.canDeliverUserEvent(connection, event)) connection.response.write(formatUserSseEvent(event))
        connection.lastEventId = event.id
      }
    }
    connection.hydrating = false
  }

  const hydrateThreadConnection = async (connection: ThreadSseConnection): Promise<void> => {
    if (!await threadEntitled(connection)) return
    const backlog = await input.transport.listThreadEvents(connection.threadId, connection.lastSequence)
    for (const event of backlog) {
      if (event.sequence <= connection.lastSequence) continue
      if (!await threadEntitled(connection)) return
      if (!LIVE_ONLY_THREAD_EVENTS.has(event.event)) {
        connection.response.write(formatSseEvent({ kind: 'sse', ...event }))
      }
      connection.lastSequence = event.sequence
    }
    await finishThreadHydration(connection)
  }

  const hydrateUserConnection = async (connection: UserSseConnection): Promise<void> => {
    if (!await userEntitled(connection)) return
    const backlog = await input.transport.listRealtimeEventsAfter({
      afterEventId: connection.lastEventId, channelIds: [...connection.channelIds],
      organizationId: connection.organizationId, userId: connection.userId, teamId: connection.teamId,
    })
    for (const event of backlog.events) {
      if (event.id <= connection.lastEventId) continue
      if (!await userEntitled(connection)) return
      if (await gate.canDeliverUserEvent(connection, event)) connection.response.write(formatUserSseEvent(event))
      connection.lastEventId = event.id
    }
    if (!await userEntitled(connection)) return
    if (backlog.truncated) connection.response.write(formatRealtimeGapEvent())
    await finishUserHydration(connection)
  }

  /** Recover registered sockets without weakening the gate on a failed read. */
  const resyncRegisteredConnections = async (): Promise<void> => {
    for (const connection of [...input.threadSseConnections, ...input.userSseConnections]) {
      if (connection.hydrating) continue
      connection.hydrating = true
      try {
        if (connection.kind === 'thread') await hydrateThreadConnection(connection)
        else await hydrateUserConnection(connection)
      } catch (error) {
        try {
          if (connection.kind === 'thread') await finishThreadHydration(connection)
          else await finishUserHydration(connection)
        } catch {
          // An unavailable authority grants no buffered delivery. A new socket
          // can replay from the client's last delivered watermark after recovery.
          close(connection)
        }
        logger.warn({ err: String(error), lane: connection.kind },
          'realtime backlog re-read after LISTEN recovery failed for a connection')
      }
    }
  }
  return { hydrateThreadConnection, hydrateUserConnection, resyncRegisteredConnections }
}
