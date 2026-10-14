import type { RealtimeNotificationPayload, RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'
import type { SseResponseSink, ThreadSseConnection } from './connections.js'

export const formatSseEvent = (notification: Extract<RealtimeNotificationPayload, { kind: 'sse' }>) => {
  // An ephemeral notification has no `thread_stream_events` row, so its
  // `sequence` is a placeholder: writing it as `id:` would rewind the client's
  // Last-Event-ID and make the next reconnect replay from the wrong point.
  const idLine = notification.ephemeral ? '' : `id: ${notification.sequence}\n`
  return `${idLine}event: ${notification.event}\ndata: ${JSON.stringify(notification.data)}\n\n`
}

// Per-connection backpressure. A slow reader must never grow an unbounded
// in-process buffer, so once the socket reports a full write buffer every
// ephemeral event is dropped for that connection until it drains; the client
// sees a `seq` gap and re-bootstraps over REST. Durable events keep Node's
// own buffering, which the replay watermark already makes recoverable.
export const writeThreadSseEvent = (
  connection: ThreadSseConnection,
  notification: Extract<RealtimeNotificationPayload, { kind: 'sse' }>,
): void => {
  if (notification.ephemeral && connection.saturated) {
    return
  }

  if (!connection.response.write(formatSseEvent(notification)) && !connection.saturated) {
    connection.saturated = true
    connection.response.once('drain', () => {
      connection.saturated = false
    })
  }
}

export const formatUserSseEvent = (event: RealtimeReplayEvent) =>
  `id: ${event.id.toString()}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event.payload)}\n\n`

/**
 * The same frame with no `id:`, for a notification that carries no `eventId`.
 * Those come from an older publisher mid rolling deploy, and they still have to
 * reach the user lane: a client parked on a new replica would otherwise see
 * nothing at all from an old one for the whole length of the deploy. But the
 * `realtime_events` id such an event would replay from is unknown here, so
 * writing any `id:` would move the client's Last-Event-ID onto a value its next
 * reconnect cannot resume from. Delivered live, never bookkept — the same
 * bargain an ephemeral thread event strikes.
 */
export const formatLiveUserSseEvent = (message: WsEventMessage) =>
  `event: ${message.event}\ndata: ${JSON.stringify(message)}\n\n`

/**
 * The event name a truncated replay is announced under, and the frame itself.
 *
 * `MAX_REPLAY_EVENTS` used to cut a long replay off in silence (horizontal-
 * scaling audit 2.9), which is the worst version of a cap: the client's
 * `Last-Event-ID` advances to the last row it was sent and it believes it is
 * caught up, while the events the cap withheld are carried past by every live
 * event that follows and can never be replayed again (`id > watermark`). The
 * only recovery is for the client to re-read its state over REST, and it can
 * only decide to do that if it is told.
 *
 * No `id:`, deliberately: this is a signal about the stream, not an event in
 * it, and writing one would move the very watermark the signal is about. The
 * name is shared with the admin's handler through
 * `admin/src/facades/realtime/realtime-gap.ts`, which turns it into that
 * re-read; an older client that has never heard of it ignores an unknown event
 * name and is no worse off than it is today.
 */
export const REALTIME_GAP_EVENT = 'realtime.gap'

export type RealtimeGapReason = 'replay_truncated' | 'replay_scope_missing' | 'replay_unavailable'
export const formatRealtimeGapEvent = (reason: RealtimeGapReason = 'replay_truncated') =>
  `event: ${REALTIME_GAP_EVENT}\ndata: ${JSON.stringify({ reason })}\n\n`

// The last frame a draining replica writes to an SSE stream. `retry:` resets
// the EventSource reconnection time to 2 s for any native-EventSource client;
// the admin runs its own fetch-based loop (`admin/src/lib/sse.ts` drops the
// field) and reconnects on its own base backoff, so the line costs nothing
// there and is the whole signal for a client that does use EventSource. No
// `id:` — this frame is not a replayable event and must not move the
// client's Last-Event-ID watermark.
const SHUTDOWN_SSE_FRAME = 'retry: 2000\nevent: shutdown\ndata: {}\n\n'

/** Real ServerResponse ends once; repeated denial paths share that boundary. */
export const endSseResponse = (response: SseResponseSink): void => {
  if (!response.writableEnded) response.end?.()
}

// Fastify 5.8.4 leaves `forceCloseConnections` at `'idle'` — verified in
// `node_modules/fastify/lib/server.js:131-137`, where a non-boolean option
// becomes `'idle'` on any Node that exposes `server.closeIdleConnections()`.
// `'idle'` closes only *idle* sockets, and an open SSE stream is an in-flight
// request, so `app.close()` on its own waits for every live stream and the
// drain never finishes. The hub therefore ends its own streams before the
// server closes — it owns the registries, so the terminator lives here with
// them and `hub.ts` calls it from `closeLiveConnections`.
export const endSseConnectionForShutdown = (response: SseResponseSink): void => {
  try {
    if (response.writableEnded) {
      return
    }

    response.write(SHUTDOWN_SSE_FRAME)
    endSseResponse(response)
  } catch {
    // The peer already went away; nothing left to drain on this socket.
  }
}

