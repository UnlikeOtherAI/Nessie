import type { createSseSessionLifetime } from './sse-session-lifetime.js'
import type { PgRealtimeTransport } from '@nessie/runtime'

import { captureApiFault } from '../lib/api-faults.js'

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
// (GET /api/v1/messaging/threads/:threadId/runs/:runId/thinking) and a composing document
// over GET /api/v1/messaging/threads/:threadId/document-streams/:sessionId. Replaying live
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
  sessions: ReturnType<typeof createSseSessionLifetime>
  canReadThread: (connection: ThreadSseConnection) => Promise<boolean>
  canReadUserReplay: (connection: UserSseConnection, event: UserSseConnection['pending'][number]) => Promise<boolean>
  resetConnectionGates: (connection: object) => void
  canReadTeam?: (connection: UserSseConnection) => Promise<boolean>
  threadSseConnections: Set<ThreadSseConnection>
  transport: Pick<PgRealtimeTransport, 'listRealtimeEventsAfter' | 'listThreadEvents'>
  userSseConnections: Set<UserSseConnection>
}) => {
  const logger = input.logger ?? defaultFanOutLogger

  /** Caller sets `hydrating` before calling and owns the error. */
  const hydrateThreadConnection = async (connection: ThreadSseConnection): Promise<void> => {
    const backlog = await input.transport.listThreadEvents(
      connection.threadId,
      connection.lastSequence,
    )
    input.resetConnectionGates(connection)
    if (!await input.sessions.admits(connection, true) || !await input.canReadThread(connection)) {
      input.sessions.close(connection)
      return
    }
    if (!input.threadSseConnections.has(connection)) return
    for (const event of backlog) {
      if (event.sequence <= connection.lastSequence) {
        continue
      }

      if (LIVE_ONLY_THREAD_EVENTS.has(event.event)) {
        // The watermark still advances across them, so the stream carries on
        // from the real head of the log.
        connection.lastSequence = event.sequence
        continue
      }

      connection.response.write(formatSseEvent({ kind: 'sse', ...event }))
      connection.lastSequence = event.sequence
    }

    for (const event of connection.pending.sort((a, b) => a.sequence - b.sequence)) {
      if (event.sequence <= connection.lastSequence) continue
      connection.response.write(formatSseEvent(event))
      connection.lastSequence = event.sequence
    }
    connection.pending = []
    connection.hydrating = false
  }

  const hydrateUserConnection = async (connection: UserSseConnection): Promise<void> => {
    const backlog = await input.transport.listRealtimeEventsAfter({
      afterEventId: connection.lastEventId,
      channelIds: [...connection.channelIds],
      organizationId: connection.organizationId,
      userId: connection.userId,
      teamId: connection.teamId,
    })
    input.resetConnectionGates(connection)
    if (!await input.sessions.admits(connection, true)
      || (connection.teamId && input.canReadTeam && !(await input.canReadTeam(connection)))) {
      input.sessions.close(connection)
      return
    }
    const writeBatch = async (events: UserSseConnection['pending']) => {
      for (const event of events) {
        if (!input.userSseConnections.has(connection)) return
        if (event.id <= connection.lastEventId) continue
        const allowed = await input.canReadUserReplay(connection, event)
        if (!await input.sessions.admits(connection) || !input.userSseConnections.has(connection)) return
        if (allowed) connection.response.write(formatUserSseEvent(event))
        connection.lastEventId = event.id
      }
    }
    await writeBatch(backlog.events)
    if (!input.userSseConnections.has(connection)) return
    if (backlog.truncated) {
      // The replay cap cut this one short, so the client is behind by an
      // unknown amount and cannot find out on its own: its `Last-Event-ID` now
      // points at the last row it received, and every live event that follows
      // carries the watermark further past what the cap withheld. Replay is
      // `id > watermark`, so a later reconnect will not return them either.
      // The frame carries no `id:` — it is not an event and must not move that
      // watermark — and the client answers it by re-reading over REST.
      connection.response.write(formatRealtimeGapEvent())
    }

    while (connection.pending.length) {
      const batch = connection.pending
      connection.pending = []
      await writeBatch(batch.sort((a, b) => a.id < b.id ? -1 : 1))
    }
    connection.hydrating = false
  }

  /**
   * Re-read the backlog for every connection this replica already holds.
   *
   * Run when the LISTEN connection comes back. Sockets are kept alive by
   * keepalives, so a client whose events were swallowed by the gap has no way
   * to know and no reason to reconnect; the watermark each connection carries is
   * what makes the gap recoverable from this side.
   *
   * A connection that is *still* hydrating is skipped rather than hydrated
   * twice, and that is not a hole: this runs after the `LISTEN` has been
   * re-issued, so such a connection's own in-flight read is guaranteed to
   * observe the log at or after the moment live delivery resumed, and anything
   * published from that moment on is already queued in its `pending`.
   *
   * WebSocket connections carry no watermark — they are live-only by
   * construction, with no replay and no `Last-Event-ID` — so there is nothing to
   * re-read for them and they are deliberately not touched here.
   */
  const resyncRegisteredConnections = async (): Promise<void> => {
    for (const connection of [...input.threadSseConnections]) {
      if (connection.hydrating) {
        continue
      }
      connection.hydrating = true
      try {
        await hydrateThreadConnection(connection)
      } catch (error) {
        if (!input.threadSseConnections.has(connection)) continue
        captureApiFault(error, 'realtime', 'realtime_replay_failed')
        // Reconnect through request admission if replay or its authorization failed.
        input.sessions.close(connection)
        logger.warn(
          { err: String(error), lane: 'thread', threadId: connection.threadId },
          'realtime backlog re-read after LISTEN recovery failed for a connection',
        )
      }
    }

    for (const connection of [...input.userSseConnections]) {
      if (connection.hydrating) {
        continue
      }
      connection.hydrating = true
      try {
        await hydrateUserConnection(connection)
      } catch (error) {
        if (!input.userSseConnections.has(connection)) continue
        captureApiFault(error, 'realtime', 'realtime_replay_failed')
        input.sessions.close(connection)
        logger.warn(
          { err: String(error), lane: 'user', userId: connection.userId },
          'realtime backlog re-read after LISTEN recovery failed for a connection',
        )
      }
    }
  }

  return { hydrateThreadConnection, hydrateUserConnection, resyncRegisteredConnections }
}
