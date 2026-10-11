import {
  LOCAL_INFERENCE_CHANNEL_PATH,
  parseLocalInferenceChannelApiMessage,
  type LocalInferenceChannelWorkerMessage,
  type LocalInferenceFrameChannel,
  type LocalInferenceFrameHandler,
} from '@nessie/runtime'

/**
 * The worker's side of the frame relay: one internal WebSocket to every API
 * replica, because the worker cannot know which replica holds a host's socket.
 * Every `watch` goes to every replica, and the one holding the host forwards
 * that attempt's frames; a frame arriving twice (a host moving between
 * replicas) is the dispatch's to ignore, by sequence. A socket that drops is
 * re-opened with backoff and re-told every live watch, and a frame lost
 * meanwhile is a gap the receipt fills. Nothing here touches Postgres.
 */

/** The part of a WebSocket the client uses: the WHATWG shape Node's global `WebSocket` has. */
export type ChannelSocket = {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
}

export type OpenChannelSocket = (url: string, headers: Readonly<Record<string, string>>) => ChannelSocket

export type LocalInferenceChannelClient = LocalInferenceFrameChannel & {
  /** Close every socket and stop reconnecting; for the worker's teardown. */
  close(): void
}

const OPEN = 1
const RECONNECT_INITIAL_MS = 1_000
const RECONNECT_MAX_MS = 30_000

type NodeWebSocketConstructor = new (
  url: string,
  init: { headers: Readonly<Record<string, string>> },
) => ChannelSocket

/**
 * Node's global `WebSocket` is undici's, which takes request headers in its
 * init dictionary — the only way to send the bearer on the upgrade. The global
 * is typed here rather than through `@types/node`, which predates it.
 */
export const openNodeChannelSocket: OpenChannelSocket = (url, headers) => {
  const NodeWebSocket = (globalThis as unknown as { WebSocket?: NodeWebSocketConstructor }).WebSocket
  if (!NodeWebSocket) throw new Error('This Node.js runtime has no global WebSocket.')
  return new NodeWebSocket(url, { headers })
}

const channelUrl = (origin: string): string => {
  const url = new URL(LOCAL_INFERENCE_CHANNEL_PATH, origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

type Watcher = { dispatchFence: number; onFrame: LocalInferenceFrameHandler }

type Replica = {
  readonly url: string
  socket: ChannelSocket | null
  delayMs: number
  timer: ReturnType<typeof setTimeout> | null
}

export const createLocalInferenceChannelClient = (input: {
  origins: readonly string[]
  secret: string
  openSocket?: OpenChannelSocket
  report?: (message: string, error?: unknown) => void
}): LocalInferenceChannelClient => {
  if (input.origins.length === 0) throw new Error('The local-inference channel needs at least one API origin.')
  const openSocket = input.openSocket ?? openNodeChannelSocket
  const report = input.report ?? ((message: string, error?: unknown) => {
    console.error(`[worker.local-inference-channel] ${message}`, ...(error === undefined ? [] : [error]))
  })
  const headers = { authorization: `Bearer ${input.secret}` }
  // Per client, never per module: the watch table is this process's own.
  const watches = new Map<string, Set<Watcher>>()
  const replicas: Replica[] = input.origins.map((origin) => ({
    url: channelUrl(origin), socket: null, delayMs: RECONNECT_INITIAL_MS, timer: null,
  }))
  let closed = false

  const send = (replica: Replica, message: LocalInferenceChannelWorkerMessage): void => {
    const socket = replica.socket
    if (!socket || socket.readyState !== OPEN) return
    try {
      socket.send(JSON.stringify(message))
    } catch (error) {
      // The close that follows re-opens the socket and re-sends every watch.
      report(`could not write to ${replica.url}`, error)
    }
  }

  const broadcast = (message: LocalInferenceChannelWorkerMessage): void => {
    for (const replica of replicas) send(replica, message)
  }

  const fenceOf = (watchers: Set<Watcher>): number | null => {
    for (const watcher of watchers) return watcher.dispatchFence
    return null
  }

  const deliver = (raw: unknown): void => {
    const message = typeof raw === 'string' ? parseLocalInferenceChannelApiMessage(raw) : null
    if (!message) {
      report('ignored a malformed message from an API replica')
      return
    }
    for (const watcher of watches.get(message.attemptId) ?? []) {
      if (watcher.dispatchFence !== message.dispatchFence) continue
      try { watcher.onFrame(message) } catch (error) { report('a frame watcher threw', error) }
    }
  }

  const scheduleReconnect = (replica: Replica): void => {
    if (closed || replica.timer) return
    replica.timer = setTimeout(() => {
      replica.timer = null
      connect(replica)
    }, replica.delayMs)
    replica.timer.unref()
    replica.delayMs = Math.min(replica.delayMs * 2, RECONNECT_MAX_MS)
  }

  const connect = (replica: Replica): void => {
    if (closed) return
    let socket: ChannelSocket
    try {
      socket = openSocket(replica.url, headers)
    } catch (error) {
      report(`could not open ${replica.url}`, error)
      scheduleReconnect(replica)
      return
    }
    replica.socket = socket
    socket.addEventListener('open', () => {
      if (replica.socket !== socket) return
      replica.delayMs = RECONNECT_INITIAL_MS
      for (const [attemptId, watchers] of watches) {
        const dispatchFence = fenceOf(watchers)
        if (dispatchFence !== null) send(replica, { type: 'watch', attemptId, dispatchFence })
      }
    })
    socket.addEventListener('message', (event) => {
      if (replica.socket === socket) deliver(event.data)
    })
    // `error` is always followed by `close`; reconnecting once is the close's job.
    socket.addEventListener('error', () => undefined)
    socket.addEventListener('close', () => {
      if (replica.socket !== socket) return
      replica.socket = null
      scheduleReconnect(replica)
    })
  }

  for (const replica of replicas) connect(replica)

  return {
    watch(attemptId, dispatchFence, onFrame) {
      if (closed) throw new Error('The local-inference channel is closed.')
      const watcher: Watcher = { dispatchFence, onFrame }
      let watchers = watches.get(attemptId)
      if (!watchers) {
        watchers = new Set()
        watches.set(attemptId, watchers)
        broadcast({ type: 'watch', attemptId, dispatchFence })
      }
      watchers.add(watcher)
      return () => {
        const current = watches.get(attemptId)
        if (!current?.delete(watcher) || current.size > 0) return
        watches.delete(attemptId)
        if (!closed) broadcast({ type: 'unwatch', attemptId })
      }
    },
    close() {
      closed = true
      watches.clear()
      for (const replica of replicas) {
        if (replica.timer) clearTimeout(replica.timer)
        replica.timer = null
        const socket = replica.socket
        replica.socket = null
        try { socket?.close(1001, 'worker stopping') } catch { /* already closing */ }
      }
    },
  }
}
