/**
 * The local-inference frame relay between API replicas and workers.
 *
 * A frame never touches Postgres: the API replica holding a host's socket
 * hands each frame to whoever is watching that attempt, and a frame nobody
 * watches is dropped, because the sealed receipt is the only capture. A worker
 * watches over one internal WebSocket per API replica
 * (`LOCAL_INFERENCE_CHANNEL_PATH`, bearer `NESSIE_INTERNAL_SERVICE_SECRET`);
 * the embedded local-mode worker watches the API's own relay in process.
 */

export const LOCAL_INFERENCE_CHANNEL_PATH = '/api/internal/local-inference/channel'
export const LOCAL_INFERENCE_CHANNEL_BEAT_HEADER = 'x-nessie-local-inference-channel-beat'
export const LOCAL_INFERENCE_CHANNEL_BEAT_SECONDS = 15

/** One frame exactly as the host sent it. `data` is the host's base64url frame. */
export type LocalInferenceRelayFrame = {
  attemptId: string
  dispatchFence: number
  sequence: number
  final: boolean
  data: string
}

/** Worker → API over the internal channel. */
export type LocalInferenceChannelWorkerMessage =
  | { type: 'watch'; attemptId: string; dispatchFence: number }
  | { type: 'unwatch'; attemptId: string }

/** API → worker over the internal channel. */
export type LocalInferenceChannelApiMessage =
  | ({ type: 'frame' } & LocalInferenceRelayFrame)
  | { type: 'ready'; beatSeconds: number }
  | { type: 'beat' }

export type LocalInferenceFrameHandler = (frame: LocalInferenceRelayFrame) => void

/** What a waiting dispatch needs; the socket client and the in-process relay both implement it. */
export interface LocalInferenceFrameChannel {
  watch(attemptId: string, dispatchFence: number, onFrame: LocalInferenceFrameHandler): () => void
}

/** The per-process watch table an API replica forwards into. */
export type LocalInferenceFrameRelay = LocalInferenceFrameChannel & {
  /** Hand a frame to every watcher of its attempt and fence; returns how many received it. */
  publish(frame: LocalInferenceRelayFrame): number
  watching(attemptId: string): boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BASE64URL = /^[A-Za-z0-9_-]+$/
// base64url of the 16 KiB frame cap (`LOCAL_INFERENCE_MAX_FRAME_BYTES` in @nessie/schemas)
const MAX_DATA_CHARS = 21_848

const isFence = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0

const record = (raw: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(raw)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch { return null }
}

/** Strict parse of a worker message; anything else is a protocol violation. */
export const parseLocalInferenceChannelWorkerMessage = (raw: string): LocalInferenceChannelWorkerMessage | null => {
  const value = record(raw)
  if (!value || typeof value.attemptId !== 'string' || !UUID.test(value.attemptId)) return null
  if (value.type === 'watch' && Object.keys(value).length === 3 && isFence(value.dispatchFence)) {
    return { type: 'watch', attemptId: value.attemptId, dispatchFence: value.dispatchFence }
  }
  if (value.type === 'unwatch' && Object.keys(value).length === 2) return { type: 'unwatch', attemptId: value.attemptId }
  return null
}

/** Strict parse of an API message (`frame`, negotiated `ready`, or `beat`). */
export const parseLocalInferenceChannelApiMessage = (raw: string): LocalInferenceChannelApiMessage | null => {
  const value = record(raw)
  if (!value) return null
  if (value.type === 'beat' && Object.keys(value).length === 1) return { type: 'beat' }
  if (value.type === 'ready' && Object.keys(value).length === 2
    && Number.isSafeInteger(value.beatSeconds) && (value.beatSeconds as number) >= 5
    && (value.beatSeconds as number) <= 60) {
    return { type: 'ready', beatSeconds: value.beatSeconds as number }
  }
  if (value.type !== 'frame' || Object.keys(value).length !== 6) return null
  const { attemptId, data, dispatchFence, final, sequence } = value
  if (typeof attemptId !== 'string' || !UUID.test(attemptId) || !isFence(dispatchFence) || !isFence(sequence)
    || typeof final !== 'boolean' || typeof data !== 'string' || data.length > MAX_DATA_CHARS
    || !BASE64URL.test(data)) return null
  return { type: 'frame', attemptId, data, dispatchFence, final, sequence }
}

/**
 * In-process relay: the API replica's watch table, and the whole channel for
 * the embedded local-mode worker. Created by its owner, never module state.
 */
export const createLocalInferenceFrameRelay = (): LocalInferenceFrameRelay => {
  const watchers = new Map<string, Set<{ dispatchFence: number; onFrame: LocalInferenceFrameHandler }>>()
  return {
    watch(attemptId, dispatchFence, onFrame) {
      const watcher = { dispatchFence, onFrame }
      let set = watchers.get(attemptId)
      if (!set) { set = new Set(); watchers.set(attemptId, set) }
      set.add(watcher)
      return () => {
        const current = watchers.get(attemptId)
        current?.delete(watcher)
        if (current?.size === 0) watchers.delete(attemptId)
      }
    },
    publish(frame) {
      let delivered = 0
      for (const watcher of watchers.get(frame.attemptId) ?? []) {
        if (watcher.dispatchFence !== frame.dispatchFence) continue
        try { watcher.onFrame(frame); delivered += 1 } catch { /* one watcher cannot stop another */ }
      }
      return delivered
    },
    watching: (attemptId) => (watchers.get(attemptId)?.size ?? 0) > 0,
  }
}
