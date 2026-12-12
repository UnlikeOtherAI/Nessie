import type { WebSocket } from '@fastify/websocket'
import {
  EXECUTOR_DAEMON_SOCKET_BEAT_SECONDS, ExecutorDaemonSocketConnectSchema, type ExecutorDaemonSocketConnect,
  type ExecutorDaemonSocketServerFrame, type ExecutorDaemonWakeTopic,
} from '@nessie/schemas'

import type { ExecutorDaemonWakeHub } from './executor-daemon-wake.js'

/** Close code for a socket whose credential was refused or whose connection no longer stands. */
export const EXECUTOR_DAEMON_SOCKET_REFUSED = 4401


export const EXECUTOR_DAEMON_POLL_SECONDS = 15

const CONNECT_TIMEOUT_MS = 10_000
const PING_INTERVAL_MS = 15_000
const RECHECK_INTERVAL_MS = 60_000
const VIEWER_WAKE_INTERVAL_MS = 1_000
const MAX_MESSAGE_BYTES = 4 * 1024
const MAX_BUFFERED_BYTES = 64 * 1024

const tuneTcpSocket = (socket: WebSocket): void => {
  const raw = (socket as unknown as {
    _socket?: {
      setNoDelay?: (noDelay?: boolean) => void
      setKeepAlive?: (enable?: boolean, initialDelay?: number) => void
    }
  })._socket
  raw?.setNoDelay?.(true)
  raw?.setKeepAlive?.(true, 15_000)
}

export type ExecutorDaemonSocketDeps = {
  hub: ExecutorDaemonWakeHub
  /** The poll's own admission; throws when it refuses. */
  authorize: (credential: ExecutorDaemonSocketConnect) => Promise<{ executorId: string; connectionEpoch: bigint }>
  /** Whether the admitted connection still stands (`executorDaemonSocketIsCurrent`). */
  isCurrent: (executorId: string, connectionEpoch: bigint) => Promise<boolean>
  log?: (message: string) => void
  connectTimeoutMs?: number
  pingIntervalMs?: number
  recheckIntervalMs?: number
  viewerWakeIntervalMs?: number
  beatIntervalMs?: number
  now?: () => number
}

/**
 * One daemon's doorbell (docs/executor-protocol/live-sessions.md). It holds
 * only the admitted identity, a liveness flag and the viewer-wake coalescer;
 * every fact the daemon acts on it fetches through its signed HTTP exchanges.
 *
 * - The first message must be the signed connect within ten seconds, or the
 *   socket closes with 4401; so does a refused credential.
 * - A wake for a command, a close or a person's action goes out at once. A
 *   viewer's wake is coalesced to one frame a second, trailing, so a page
 *   polling every half second still reaches the daemon within a second.
 * - A ping every twenty seconds; a socket that did not answer the last one is
 *   terminated. Every minute the admission is asked again, so a revoked,
 *   paused or re-claimed machine loses its socket on this replica too.
 * - A `beat` frame after every `EXECUTOR_DAEMON_SOCKET_BEAT_SECONDS` in which
 *   no other frame went out, so the daemon, which cannot see the server's
 *   pings from every WebSocket library, can tell a half-open socket by three
 *   missed beats and reconnect.
 */
export const attachExecutorDaemonSocket = (socket: WebSocket, deps: ExecutorDaemonSocketDeps): void => {
  tuneTcpSocket(socket)
  const now = deps.now ?? Date.now
  const viewerInterval = deps.viewerWakeIntervalMs ?? VIEWER_WAKE_INTERVAL_MS
  let closed = false
  let opening = false
  let alive = true
  let removeFromHub: (() => void) | null = null
  let identity: { executorId: string; connectionEpoch: bigint } | null = null
  let lastViewerWakeAt = Number.NEGATIVE_INFINITY
  let viewerTimer: ReturnType<typeof setTimeout> | null = null
  let beatTimer: ReturnType<typeof setTimeout> | null = null
  const timers: Array<ReturnType<typeof setInterval>> = []

  const cleanup = (): void => {
    for (const timer of timers) clearInterval(timer)
    timers.length = 0
    if (viewerTimer) clearTimeout(viewerTimer)
    viewerTimer = null
    if (beatTimer) clearTimeout(beatTimer)
    beatTimer = null
    removeFromHub?.()
    removeFromHub = null
  }
  const close = (code: number, reason: string): void => {
    if (closed) return
    closed = true
    cleanup()
    socket.close(code, reason)
  }
  const send = (frame: ExecutorDaemonSocketServerFrame): void => {
    if (closed || socket.readyState !== 1) return
    // A daemon that stops reading would otherwise buffer every wake here.
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) { close(1013, 'Daemon is not reading.'); return }
    socket.send(JSON.stringify(frame))
    // Silence is what a beat fills: every frame restarts the wait for the next one.
    if (beatTimer) clearTimeout(beatTimer)
    beatTimer = setTimeout(() => send({ type: 'beat' }),
      deps.beatIntervalMs ?? EXECUTOR_DAEMON_SOCKET_BEAT_SECONDS * 1_000)
    beatTimer.unref?.()
  }
  const sendViewerWake = (): void => {
    viewerTimer = null
    lastViewerWakeAt = now()
    send({ type: 'wake', topics: ['session_views'] })
  }
  const wake = (topics: readonly ExecutorDaemonWakeTopic[], viewer: boolean): void => {
    if (closed || !identity) return
    if (!viewer) {
      // Any session_views frame also answers a viewer waiting for one.
      if (topics.includes('session_views')) {
        if (viewerTimer) { clearTimeout(viewerTimer); viewerTimer = null }
        lastViewerWakeAt = now()
      }
      send({ type: 'wake', topics: [...new Set(topics)] })
      return
    }
    if (viewerTimer) return
    const wait = lastViewerWakeAt + viewerInterval - now()
    if (wait <= 0) { sendViewerWake(); return }
    viewerTimer = setTimeout(sendViewerWake, wait)
    viewerTimer.unref?.()
  }

  const connectTimer = setTimeout(() => {
    if (!identity) close(4401, 'Connect expected.')
  }, deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS)
  connectTimer.unref?.()
  timers.push(connectTimer)

  const connect = async (credential: ExecutorDaemonSocketConnect): Promise<void> => {
    let admitted: { executorId: string; connectionEpoch: bigint }
    try {
      admitted = await deps.authorize(credential)
    } catch {
      close(EXECUTOR_DAEMON_SOCKET_REFUSED, 'Executor unavailable.')
      return
    }
    if (closed) return
    identity = admitted
    clearTimeout(connectTimer)
    removeFromHub = deps.hub.add({
      executorId: admitted.executorId,
      connectionEpoch: admitted.connectionEpoch,
      wake,
      close,
    })
    send({ type: 'ready', pollSeconds: EXECUTOR_DAEMON_POLL_SECONDS })
    const ping = setInterval(() => {
      if (!alive) { closed = true; cleanup(); socket.terminate(); return }
      alive = false
      socket.ping()
    }, deps.pingIntervalMs ?? PING_INTERVAL_MS)
    ping.unref?.()
    const recheck = setInterval(() => {
      void deps.isCurrent(admitted.executorId, admitted.connectionEpoch).then((current) => {
        if (!current) close(EXECUTOR_DAEMON_SOCKET_REFUSED, 'Executor connection ended.')
      }).catch((error: unknown) => {
        // A failed read is not a refusal; the next minute asks again.
        deps.log?.(`executor daemon socket recheck failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }, deps.recheckIntervalMs ?? RECHECK_INTERVAL_MS)
    recheck.unref?.()
    timers.push(ping, recheck)
  }

  socket.on('pong', () => { alive = true })
  socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[], binary: boolean) => {
    if (closed) return
    // The connect is the only message; anything after it, or anything else, ends the socket.
    if (opening || identity) { close(1008, 'Unexpected message.'); return }
    const bytes = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as Buffer)
    if (binary || bytes.byteLength > MAX_MESSAGE_BYTES) { close(1009, 'Message refused.'); return }
    let value: unknown
    try { value = JSON.parse(bytes.toString('utf8')) } catch { close(1007, 'Malformed message.'); return }
    const parsed = ExecutorDaemonSocketConnectSchema.safeParse(value)
    if (!parsed.success) { close(EXECUTOR_DAEMON_SOCKET_REFUSED, 'Connect expected.'); return }
    opening = true
    void connect(parsed.data)
  })
  socket.on('close', () => { closed = true; cleanup() })
  socket.on('error', () => { closed = true; cleanup() })
}
