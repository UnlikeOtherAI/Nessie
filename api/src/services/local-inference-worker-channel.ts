import type { WebSocket } from '@fastify/websocket'
import {
  parseLocalInferenceChannelWorkerMessage, type LocalInferenceChannelApiMessage, type LocalInferenceFrameRelay,
} from '@nessie/runtime'

const PING_INTERVAL_MS = 20_000
const MAX_MESSAGE_BYTES = 4 * 1024
const MAX_WATCHES = 4_096
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024

/**
 * One worker's internal channel to this replica. The worker names the
 * attempts it is waiting on; this replica hands it every frame its host
 * sockets relay for them. Nothing here is stored, and a closed channel simply
 * stops watching: the worker reads the sealed receipt either way.
 */
export const attachLocalInferenceWorkerChannel = (socket: WebSocket, deps: {
  frames: LocalInferenceFrameRelay
  register: (close: (code: number, reason: string) => void) => () => void
  pingIntervalMs?: number
}): void => {
  const watches = new Map<string, () => void>()
  let closed = false
  let alive = true
  const close = (code: number, reason: string): void => {
    if (closed) return
    closed = true
    socket.close(code, reason)
  }
  const unregister = deps.register(close)
  const send = (message: LocalInferenceChannelApiMessage): void => {
    if (closed || socket.readyState !== 1) return
    // A worker that stops reading loses its frames, never this replica's memory.
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) { close(1013, 'Worker is not reading.'); return }
    socket.send(JSON.stringify(message))
  }

  socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[], binary: boolean) => {
    const bytes = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as Buffer)
    if (closed) return
    if (binary || bytes.byteLength > MAX_MESSAGE_BYTES) { close(1009, 'Message refused.'); return }
    const message = parseLocalInferenceChannelWorkerMessage(bytes.toString('utf8'))
    if (!message) { close(1008, 'Malformed message.'); return }
    watches.get(message.attemptId)?.()
    watches.delete(message.attemptId)
    if (message.type === 'unwatch') return
    if (watches.size >= MAX_WATCHES) { close(1008, 'Too many watched attempts.'); return }
    watches.set(message.attemptId, deps.frames.watch(message.attemptId, message.dispatchFence, (frame) => {
      send({ type: 'frame', ...frame })
    }))
  })

  const interval = setInterval(() => {
    if (!alive) { socket.terminate(); return }
    alive = false
    socket.ping()
  }, deps.pingIntervalMs ?? PING_INTERVAL_MS)
  interval.unref()
  socket.on('pong', () => { alive = true })
  socket.on('error', () => close(1011, 'Socket error.'))
  socket.on('close', () => {
    closed = true
    clearInterval(interval)
    unregister()
    for (const unwatch of watches.values()) unwatch()
    watches.clear()
  })
}
