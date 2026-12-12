import { lookup } from 'node:dns/promises'

import {
  LOCAL_INFERENCE_CHANNEL_BEAT_HEADER,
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
 * replicas) is the dispatch's to ignore, by sequence. An origin is a name, and
 * a blue-green swap briefly runs two replicas behind it, so the client opens
 * one socket per address the name resolves to and resolves again whenever one
 * drops. A dropped socket is re-opened with backoff and re-told every live
 * watch; a frame lost meanwhile is a gap the receipt fills. Nothing here
 * touches Postgres.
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

/** Every address a hostname resolves to. */
export type ResolveChannelAddresses = (hostname: string) => Promise<string[]>

const resolveAllAddresses: ResolveChannelAddresses = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address)

export type LocalInferenceChannelClient = LocalInferenceFrameChannel & {
  /** Close every socket and stop reconnecting; for the worker's teardown. */
  close(): void
}

const OPEN = 1
const RECONNECT_INITIAL_MS = 200
const RECONNECT_MAX_MS = 15_000
const CONNECT_TIMEOUT_MS = 10_000
const DNS_REFRESH_MS = 30_000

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

// TLS is verified against the origin's name, so an `https:` origin is dialled
// by name; the in-network origins this channel is for are plain `http:` and
// are dialled once per address.
const channelUrl = (base: URL, address: string | null): string => {
  const url = new URL(LOCAL_INFERENCE_CHANNEL_PATH, base)
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  if (address !== null) url.hostname = address.includes(':') ? `[${address}]` : address
  return url.toString()
}

type Watcher = { dispatchFence: number; onFrame: LocalInferenceFrameHandler }

type LiveSocket = {
  socket: ChannelSocket
  handshake: ReturnType<typeof setTimeout> | null
  silence: ReturnType<typeof setTimeout> | null
  silenceMs: number | null
}

type Origin = {
  readonly base: URL
  /** Live sockets by the address they dialled. */
  readonly sockets: Map<string, LiveSocket>
  delayMs: number
  resolving: boolean
  timer: ReturnType<typeof setTimeout> | null
  refreshTimer: ReturnType<typeof setInterval> | null
}

export const createLocalInferenceChannelClient = (input: {
  origins: readonly string[]
  secret: string
  openSocket?: OpenChannelSocket
  resolveAddresses?: ResolveChannelAddresses
  report?: (message: string, error?: unknown) => void
  connectTimeoutMs?: number
  dnsRefreshMs?: number
  /** Override the server-negotiated three-beat silence window (for tests). */
  silenceMs?: number
}): LocalInferenceChannelClient => {
  if (input.origins.length === 0) throw new Error('The local-inference channel needs at least one API origin.')
  const openSocket = input.openSocket ?? openNodeChannelSocket
  const resolveAddresses = input.resolveAddresses ?? resolveAllAddresses
  const report = input.report ?? ((message: string, error?: unknown) => {
    console.error(`[worker.local-inference-channel] ${message}`, ...(error === undefined ? [] : [error]))
  })
  const connectTimeoutMs = input.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
  const dnsRefreshMs = input.dnsRefreshMs ?? DNS_REFRESH_MS
  const headers = {
    authorization: `Bearer ${input.secret}`,
    [LOCAL_INFERENCE_CHANNEL_BEAT_HEADER]: '1',
  }
  // Per client, never per module: the watch table is this process's own.
  const watches = new Map<string, Set<Watcher>>()
  const origins: Origin[] = input.origins.map((origin) => ({
    base: new URL(origin), sockets: new Map(), delayMs: RECONNECT_INITIAL_MS, resolving: false, timer: null,
    refreshTimer: null,
  }))
  let closed = false

  const clearEntryTimers = (entry: LiveSocket): void => {
    if (entry.handshake) clearTimeout(entry.handshake)
    entry.handshake = null
    if (entry.silence) clearTimeout(entry.silence)
    entry.silence = null
  }

  const send = (socket: ChannelSocket, message: LocalInferenceChannelWorkerMessage): void => {
    if (socket.readyState !== OPEN) return
    try {
      socket.send(JSON.stringify(message))
    } catch (error) {
      // The close that follows re-opens the socket and re-sends every watch.
      report('could not write to an API replica', error)
    }
  }

  const broadcast = (message: LocalInferenceChannelWorkerMessage): void => {
    for (const origin of origins) for (const entry of origin.sockets.values()) send(entry.socket, message)
  }

  const fenceOf = (watchers: Set<Watcher>): number | null => {
    for (const watcher of watchers) return watcher.dispatchFence
    return null
  }

  const dropEntry = (origin: Origin, key: string, entry: LiveSocket, closeReason?: string): void => {
    if (origin.sockets.get(key) !== entry) return
    clearEntryTimers(entry)
    origin.sockets.delete(key)
    if (closeReason) {
      try { entry.socket.close(4000, closeReason) } catch { /* already closing */ }
    }
    scheduleReconnect(origin)
  }

  const resetSilence = (origin: Origin, key: string, entry: LiveSocket): void => {
    if (entry.silence) clearTimeout(entry.silence)
    entry.silence = null
    if (entry.silenceMs === null || closed) return
    entry.silence = setTimeout(() => {
      entry.silence = null
      dropEntry(origin, key, entry, 'No beat from API replica.')
    }, entry.silenceMs)
    entry.silence.unref()
  }

  const deliver = (origin: Origin, key: string, entry: LiveSocket, raw: unknown): void => {
    if (entry.silenceMs !== null) resetSilence(origin, key, entry)
    const message = typeof raw === 'string' ? parseLocalInferenceChannelApiMessage(raw) : null
    if (!message) {
      report('ignored a malformed message from an API replica')
      return
    }
    if (message.type === 'ready') {
      entry.silenceMs = input.silenceMs ?? 3 * message.beatSeconds * 1_000
      resetSilence(origin, key, entry)
      return
    }
    if (message.type === 'beat') return
    for (const watcher of watches.get(message.attemptId) ?? []) {
      if (watcher.dispatchFence !== message.dispatchFence) continue
      try { watcher.onFrame(message) } catch (error) { report('a frame watcher threw', error) }
    }
  }

  const scheduleReconnect = (origin: Origin): void => {
    if (closed || origin.timer) return
    const jittered = Math.round(origin.delayMs * (0.8 + Math.random() * 0.4))
    origin.timer = setTimeout(() => {
      origin.timer = null
      void connect(origin)
    }, jittered)
    origin.timer.unref()
    origin.delayMs = Math.min(origin.delayMs * 2, RECONNECT_MAX_MS)
  }

  const open = (origin: Origin, key: string, address: string | null): void => {
    let socket: ChannelSocket
    try {
      socket = openSocket(channelUrl(origin.base, address), headers)
    } catch (error) {
      report(`could not open a socket to ${origin.base.origin}`, error)
      scheduleReconnect(origin)
      return
    }
    const entry: LiveSocket = { socket, handshake: null, silence: null, silenceMs: null }
    origin.sockets.set(key, entry)
    entry.handshake = setTimeout(() => {
      entry.handshake = null
      dropEntry(origin, key, entry, 'Connect timed out.')
    }, connectTimeoutMs)
    entry.handshake.unref()
    socket.addEventListener('open', () => {
      if (origin.sockets.get(key) !== entry) return
      if (entry.handshake) { clearTimeout(entry.handshake); entry.handshake = null }
      origin.delayMs = RECONNECT_INITIAL_MS
      for (const [attemptId, watchers] of watches) {
        const dispatchFence = fenceOf(watchers)
        if (dispatchFence !== null) send(socket, { type: 'watch', attemptId, dispatchFence })
      }
    })
    socket.addEventListener('message', (event) => {
      if (origin.sockets.get(key) === entry) deliver(origin, key, entry, event.data)
    })
    // `error` is always followed by `close`; reconnecting once is the close's job.
    socket.addEventListener('error', () => undefined)
    socket.addEventListener('close', () => {
      dropEntry(origin, key, entry)
    })
  }

  // Opens a socket for every address the origin resolves to now that has none.
  const connect = async (origin: Origin): Promise<void> => {
    if (closed || origin.resolving) return
    origin.resolving = true
    try {
      const addresses = origin.base.protocol === 'https:' ? [null] : await resolveAddresses(origin.base.hostname)
      if (closed) return
      if (addresses.length === 0) scheduleReconnect(origin)
      for (const address of addresses) {
        const key = address ?? origin.base.hostname
        if (!origin.sockets.has(key)) open(origin, key, address)
      }
    } catch (error) {
      report(`could not resolve ${origin.base.hostname}`, error)
      scheduleReconnect(origin)
    } finally {
      origin.resolving = false
    }
  }

  for (const origin of origins) {
    void connect(origin)
    // Discover newly scaled or blue-green API replicas even before an existing replica drops.
    if (origin.base.protocol !== 'https:' && dnsRefreshMs > 0) {
      origin.refreshTimer = setInterval(() => { void connect(origin) }, dnsRefreshMs)
      origin.refreshTimer.unref()
    }
  }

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
      for (const origin of origins) {
        if (origin.timer) clearTimeout(origin.timer)
        origin.timer = null
        if (origin.refreshTimer) clearInterval(origin.refreshTimer)
        origin.refreshTimer = null
        const entries = [...origin.sockets.values()]
        origin.sockets.clear()
        for (const entry of entries) {
          clearEntryTimers(entry)
          try { entry.socket.close(1001, 'worker stopping') } catch { /* already closing */ }
        }
      }
    },
  }
}
