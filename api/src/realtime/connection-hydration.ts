import type { PgRealtimeTransport, RealtimeReplayEvent, RealtimeReplayPage } from '@nessie/runtime'
import type { RealtimeGapData } from '@nessie/schemas'

import {
  formatRealtimeGapEvent,
  formatSseEvent,
  type ThreadSseConnection,
  type SseConnection,
  type UserSseConnection,
} from './notification-delivery.js'
import { defaultFanOutLogger, type RealtimeFanOutLogger } from './watermark.js'
import type { UserReplayVerdict } from './user-replay-delivery.js'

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

/**
 * Write whatever arrived while the backlog read was in flight, then open the
 * connection to live delivery again.
 *
 * Every path that ends a hydration calls this, including the resync's failure
 * arm — the one path that does not is a first registration that failed, where
 * the connection is dropped from the registry instead. A connection left
 * `hydrating` in the registry receives nothing and grows `pending` without
 * bound, which is a worse outcome than the gap the re-read was closing.
 */
export const createConnectionHydration = (input: {
  createUserReplaySession: (connection: UserSseConnection) => {
    prepare: (events: RealtimeReplayEvent[]) => Promise<void>
    deliver: (event: RealtimeReplayEvent) => Promise<UserReplayVerdict>
    finish: () => Promise<boolean>
    cleanup: () => void
  }
  finishUserHydration: (connection: UserSseConnection) => Promise<boolean>
  logger?: RealtimeFanOutLogger
  threadConnectionStillEntitled: (connection: ThreadSseConnection) => Promise<boolean>
  threadSseConnections: Set<ThreadSseConnection>
  transport: Pick<PgRealtimeTransport, 'listRealtimeEventsAfter' | 'listThreadEvents'>
  userSseConnections: Set<UserSseConnection>
}) => {
  const logger = input.logger ?? defaultFanOutLogger
  const recoveryRequested = new WeakSet<SseConnection>()
  const userAlive = (connection: UserSseConnection) => input.userSseConnections.has(connection)
    && !connection.response.writableEnded
  const threadAlive = (connection: ThreadSseConnection) => input.threadSseConnections.has(connection)
    && !connection.response.writableEnded
  const finishThreadHydration = async (connection: ThreadSseConnection): Promise<void> => {
    while (threadAlive(connection) && connection.pending.length > 0) {
      const batch = connection.pending
      connection.pending = []
      batch.sort((left, right) => left.sequence - right.sequence)
      for (const notification of batch) {
        if (notification.sequence <= connection.lastSequence) continue
        if (await input.threadConnectionStillEntitled(connection) && threadAlive(connection)) {
          connection.response.write(formatSseEvent(notification))
          connection.lastSequence = notification.sequence
        }
      }
    }
    connection.hydrating = false
  }

  // A LISTEN recovery can land after the SQL snapshot but before its promise
  // resolves. Serialize one catch-up, rather than assume that old read saw the
  // recovered log or run a second hydration against its mutable watermark.
  const replayWithRecovery = async (connection: SseConnection, read: () => Promise<void>) => {
    await read()
    const recovered = recoveryRequested.delete(connection)
    if (recovered) await read()
    return recovered
  }

  /** Caller sets `hydrating` before calling and owns the error. */
  const hydrateThreadConnection = async (connection: ThreadSseConnection, afterRecovery = false): Promise<void> => {
    let catchUp = afterRecovery
    await replayWithRecovery(connection, async () => {
      const backlog = await input.transport.listThreadEvents(connection.threadId, connection.lastSequence,
        { activeRunsOnly: !catchUp && connection.lastSequence === 0 })
      catchUp = true
      for (const event of backlog) {
        if (event.sequence <= connection.lastSequence) continue

        if (!(await input.threadConnectionStillEntitled(connection)) || !threadAlive(connection)) continue
        if (!LIVE_ONLY_THREAD_EVENTS.has(event.event)) {
          connection.response.write(formatSseEvent({ kind: 'sse', ...event }))
        }
        // Live-only previews have their existing named REST bootstrap owner.
        connection.lastSequence = event.sequence
      }
    })
    if (recoveryRequested.delete(connection) && threadAlive(connection)) {
      connection.response.write(formatRealtimeGapEvent('replay_unavailable'))
    }

    await finishThreadHydration(connection)
  }

  const hydrateUserConnection = async (connection: UserSseConnection): Promise<void> => {
    const session = input.createUserReplaySession(connection)
    try {
      const replay: RealtimeReplayEvent[] = []
      const recoveringWithoutPosition = connection.resumeCursor === undefined && connection.lastEventId === 0n
      let gapReason: RealtimeGapData['reason'] | undefined
      let gapSent = false
      const recovered = await replayWithRecovery(connection, async () => {
        const resume = connection.resumeCursor
        const scanned = connection.scannedEventId ?? 0n
        const afterEventId = resume ? resume.kind === 'resume' ? resume.eventId : 0n
          : scanned > connection.lastEventId ? scanned : connection.lastEventId
        const backlog: RealtimeReplayPage = await input.transport.listRealtimeEventsAfter({
            afterEventId,
            channelIds: [...connection.channelIds],
            organizationId: connection.organizationId,
            userId: connection.userId,
          })
        if (resume?.kind === 'invalid') backlog.cursorReset = 'replay_cursor_invalid'
        if (!userAlive(connection)) return
        // Live events were queued from zero, not judged against an untrusted
        // header. Only a validated prior position may now discard duplicates.
        if (resume) connection.lastEventId = backlog.cursorReset ? 0n : afterEventId
        connection.scannedEventId = backlog.cursorReset ? 0n : afterEventId
        delete connection.resumeCursor
        if (backlog.cursorReset && !gapSent) {
          // Refuse the old cursor before any new replay progress or pending frame.
          connection.response.write(formatRealtimeGapEvent(backlog.cursorReset))
          gapSent = true
        }
        for (const event of backlog.events) {
          if (event.id <= connection.lastEventId) continue
          replay.push(event)
          connection.scannedEventId = event.id
        }
        if (backlog.truncated) gapReason ??= 'replay_truncated'
      })
      replay.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
      await session.prepare(replay)
      for (const event of replay) {
        if (await session.deliver(event) === 'uncertain') gapReason ??= 'replay_scope_missing'
      }
      const stillUncertain = recoveryRequested.delete(connection)
      if (recoveringWithoutPosition || stillUncertain || recovered && connection.lastEventId === 0n) {
        gapReason ??= 'replay_unavailable'
      }
      if (userAlive(connection) && await session.finish()) gapReason ??= 'replay_scope_missing'
      if (gapReason && !gapSent && userAlive(connection)) {
        connection.response.write(formatRealtimeGapEvent(gapReason))
      }
    } finally {
      session.cleanup()
    }
  }

  /**
   * Re-read the backlog for every connection this replica already holds.
   *
   * Run when the LISTEN connection comes back. Sockets are kept alive by
   * keepalives, so a client whose events were swallowed by the gap has no way
   * to know and no reason to reconnect; the watermark each connection carries is
   * what makes the gap recoverable from this side.
   *
   * An in-flight hydration is marked dirty, never run twice in parallel. Its
   * SQL snapshot can predate LISTEN recovery. Its owner serializes one more
   * read and signals a gap if another recovery races that bounded catch-up.
   *
   * WebSocket connections carry no watermark — they are live-only by
   * construction, with no replay and no `Last-Event-ID` — so there is nothing to
   * re-read for them and they are deliberately not touched here.
   */
  const resyncRegisteredConnections = async (): Promise<void> => {
    for (const connection of [...input.threadSseConnections]) {
      if (connection.hydrating) {
        recoveryRequested.add(connection)
        continue
      }
      connection.hydrating = true
      try {
        await hydrateThreadConnection(connection, true)
      } catch (error) {
        // Never rethrow: one unreadable connection must not cost the rest of
        // the replica its recovery. Live delivery is restored for this one
        // either way, leaving it exactly as behind as it was before the attempt.
        if (threadAlive(connection)) connection.response.write(formatRealtimeGapEvent('replay_unavailable'))
        try { await finishThreadHydration(connection) } catch {
          input.threadSseConnections.delete(connection)
          connection.pending = []
          connection.response.end?.()
        }
        logger.warn(
          { err: String(error), lane: 'thread', threadId: connection.threadId },
          'realtime backlog re-read after LISTEN recovery failed for a connection',
        )
      }
    }

    for (const connection of [...input.userSseConnections]) {
      if (connection.hydrating) {
        recoveryRequested.add(connection)
        continue
      }
      connection.hydrating = true
      try {
        await hydrateUserConnection(connection)
      } catch (error) {
        if (userAlive(connection)) connection.response.write(formatRealtimeGapEvent('replay_unavailable'))
        try { await input.finishUserHydration(connection) } catch {
          input.userSseConnections.delete(connection)
          connection.pending = []
          connection.pendingLive = []
          connection.response.end?.()
        }
        logger.warn(
          { err: String(error), lane: 'user', userId: connection.userId },
          'realtime backlog re-read after LISTEN recovery failed for a connection',
        )
      }
    }
  }

  return { hydrateThreadConnection, hydrateUserConnection, resyncRegisteredConnections }
}
