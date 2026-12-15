import { useCallback, useRef, useState } from 'react'

export type SavedFields<Patch> = (...fields: (keyof Patch)[]) => void

/**
 * Saves a settings surface as it is changed, one request at a time.
 *
 * A switch that saves when pressed is pressed again before its save lands, and
 * the routes it calls merge a patch into the stored row by reading it first —
 * two at once and the second can carry the first one's old value back. So
 * only one patch is ever in flight; whatever changes meanwhile is merged into
 * the next one, and a burst of presses is two requests, not one per press.
 *
 * `onFailed` gets every unsaved field in the refused and discarded queued patches;
 * the surface draws them back to what the server holds. Anything queued behind
 * a refusal is dropped with it, since it was built on values the server never took.
 */
export const pendingPatchQueue = <Patch extends object>() => {
  let queued: Patch | null = null
  let outstanding: Patch | null = null
  let running = false
  return {
    /** Merges a patch into the next request; true when no request is running, so the caller starts one. */
    add: (patch: Patch): boolean => {
      queued = { ...(queued ?? {}), ...patch } as Patch
      if (running) return false
      running = true
      return true
    },
    /** The next patch to send, or null when the queue has drained. */
    next: (): Patch | null => {
      const patch = queued
      queued = null
      outstanding = patch && { ...patch }
      if (!patch) running = false
      return patch
    },
    /** A write with several requests can commit some fields before the next request fails. */
    saved: (...fields: (keyof Patch)[]) => {
      if (outstanding) for (const field of fields) delete outstanding[field]
    },
    refused: (): Patch => {
      const retry = { ...outstanding, ...queued } as Patch
      outstanding = null
      queued = null
      return retry
    },
  }
}

export const usePatchQueue = <Patch extends object>(
  send: (patch: Patch, saved: SavedFields<Patch>) => Promise<unknown>,
  onFailed: (patch: Patch, error: unknown) => void,
) => {
  const queue = useRef(pendingPatchQueue<Patch>())
  const handlers = useRef({ onFailed, send })
  handlers.current = { onFailed, send }
  const [saving, setSaving] = useState(false)

  const save = useCallback((patch: Patch) => {
    if (!queue.current.add(patch)) return
    setSaving(true)
    void (async () => {
      for (let next = queue.current.next(); next; next = queue.current.next()) {
        try {
          await handlers.current.send(next, queue.current.saved)
        } catch (error) {
          handlers.current.onFailed(queue.current.refused(), error)
        }
      }
      setSaving(false)
    })()
  }, [])

  return { save, saving }
}
