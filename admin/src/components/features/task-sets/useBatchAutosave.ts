import { useRef, useState } from 'react'
import { useAutosave } from '../../../hooks/useAutosave'

/**
 * Each edit replaces the pending batch snapshot, including an incomplete
 * edit. A cleared timer alone cannot retire a write already waiting behind
 * another request. Only send, acknowledge or offer Retry for the latest edit.
 */
export function useBatchAutosave<T extends object>(send: (value: T) => Promise<unknown>, saved?: () => void) {
  const latest = useRef(0)
  const [current, setCurrent] = useState(false)
  const writes = useAutosave<{ revision: number; value: T }>(async ({ revision, value }) => {
    if (revision !== latest.current) return false
    setCurrent(true)
    await send(value)
    if (revision === latest.current) saved?.()
    return true
  }, ({ revision }) => {
    // The queue returns the newest unsent snapshot if the preceding write fails.
    setCurrent(revision === latest.current)
  })

  const replace = (value: T | null, typed: boolean) => {
    writes.clearPending()
    setCurrent(false)
    const revision = ++latest.current
    if (!value) return
    if (typed) writes.saveAfterRest({ revision, value })
    else writes.save({ revision, value })
  }
  return {
    replace, flush: writes.flush, retry: writes.retry,
    state: current ? writes.state : 'idle' as const,
    error: current && writes.state === 'failed' ? writes.error : null,
  }
}
