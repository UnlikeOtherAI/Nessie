import { useCallback, useEffect, useRef, useState } from 'react'
import { claimError } from '../lib/claimed-errors'
import { usePatchQueue, type SavedFields } from './usePatchQueue'

export type AutosaveState = 'idle' | 'saving' | 'saved' | 'failed'

/** How long "Saved" stays on screen before the line goes quiet again. */
const SAVED_FOR_MS = 2_000
/** How long a person stops typing before what they typed is saved. */
export const AUTOSAVE_REST_MS = 800

/**
 * For forms where one save line covers several independently edited fields.
 * A later success (or a return to the stored value) settles just those fields.
 * The surface decides which refused choices to retry and which typed values
 * to take from the current input.
 */
export const useFailedFields = <Patch extends object>() => {
  const [failed, setFailed] = useState<Patch | null>(null)
  const clear = useCallback(() => setFailed(null), [])
  const refuse = (patch: Patch) => setFailed(previous => ({ ...previous, ...patch }))
  const acknowledge: SavedFields<Patch> = (...fields) => {
    setFailed(previous => {
      if (!previous || !fields.some(field => field in previous)) return previous
      const remaining = { ...previous }
      for (const field of fields) delete remaining[field]
      return Object.keys(remaining).length ? remaining : null
    })
  }
  const status = (state: AutosaveState): AutosaveState =>
    state === 'saving' ? state : failed ? 'failed' : state === 'failed' ? 'idle' : state
  return { acknowledge, clear, failed, refuse, status }
}

/**
 * Saves a setting as it is changed and says how that went
 * (docs/standards/design-system.md → "Settings save as they change").
 *
 * `save` sends at once: a switch, a select, a chip, a colour. `saveAfterRest`
 * waits for the person to stop typing, merging what they type meanwhile, and
 * `flush` sends it now — on blur, on Enter, and when the control unmounts, so
 * a field typed into and walked away from is never lost. One request is in
 * flight at a time and later changes merge into the next (`usePatchQueue`);
 * a refusal hands the patch back through `onFailed` so the surface draws its
 * fields back to what the server holds, and `retry` sends that patch again.
 * `state` feeds the one `SaveStatus` line a screen shows. The state follows
 * each write itself — "saving" as it starts, "saved" as it lands — so a write
 * that resolves inside one render batch still says it was saved. A `send`
 * that resolves `false` found nothing ready to go (every value in it held by
 * its rule), so the line goes back to what it said before.
 */
export const useAutosave = <Patch extends object>(
  send: (patch: Patch, saved: SavedFields<Patch>) => Promise<unknown>,
  onFailed?: (patch: Patch, error: unknown) => void,
) => {
  const [state, setState] = useState<AutosaveState>('idle')
  // What the line says now, readable between the awaits of one write.
  const shown = useRef<AutosaveState>('idle')
  const show = useCallback((next: AutosaveState) => {
    shown.current = next
    setState(next)
  }, [])
  const [error, setError] = useState<unknown>(null)
  const failed = useRef<Patch | null>(null)
  const handlers = useRef({ onFailed, send })
  handlers.current = { onFailed, send }
  const { save: queue } = usePatchQueue<Patch>(
    async (patch, saved) => {
      const before = shown.current
      show('saving')
      const sent = await handlers.current.send(patch, saved)
      show(sent === false ? before : 'saved')
    },
    (patch, cause) => {
      // The status line says it; the app-wide toast must not say it again.
      claimError(cause)
      failed.current = patch
      setError(cause)
      show('failed')
      handlers.current.onFailed?.(patch, cause)
    },
  )

  useEffect(() => {
    if (state !== 'saved') return undefined
    const timer = window.setTimeout(() => {
      if (shown.current === 'saved') show('idle')
    }, SAVED_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [show, state])

  const save = useCallback((patch: Patch) => {
    failed.current = null
    setError(null)
    queue(patch)
  }, [queue])

  const rest = useRef<{ patch: Patch | null; timer: number | null }>({ patch: null, timer: null })
  const clearPending = useCallback(() => {
    if (rest.current.timer !== null) {
      window.clearTimeout(rest.current.timer)
      rest.current.timer = null
    }
    rest.current.patch = null
    failed.current = null
  }, [])
  const flush = useCallback(() => {
    const patch = rest.current.patch
    if (!patch) return
    clearPending()
    save(patch)
  }, [clearPending, save])
  const saveAfterRest = useCallback((patch: Patch, restMs = AUTOSAVE_REST_MS) => {
    rest.current.patch = { ...(rest.current.patch ?? {}), ...patch } as Patch
    if (rest.current.timer !== null) window.clearTimeout(rest.current.timer)
    rest.current.timer = window.setTimeout(flush, restMs)
  }, [flush])
  // What was typed and not yet sent goes out when the control leaves the screen.
  useEffect(() => flush, [flush])

  const retry = useCallback(() => {
    const patch = failed.current
    if (patch) save(patch)
  }, [save])

  return { clearPending, error, flush, retry, save, saveAfterRest, state }
}
