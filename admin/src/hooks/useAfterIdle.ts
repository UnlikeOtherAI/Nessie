import { useEffect, useState } from 'react'

/** Without `requestIdleCallback` (Safari), wait this long instead. */
export const IDLE_FALLBACK_MS = 2_000
/** The longest an idle wait may last on a page that never goes idle. */
export const IDLE_DEADLINE_MS = 5_000

/**
 * False until the browser first reports an idle period after mount, then true
 * for good. For a read that only feeds a passive indicator, such as an unread
 * badge, so it leaves the first paint's requests alone.
 */
export const useAfterIdle = (): boolean => {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(() => setIdle(true), { timeout: IDLE_DEADLINE_MS })
      return () => window.cancelIdleCallback(handle)
    }
    const handle = window.setTimeout(() => setIdle(true), IDLE_FALLBACK_MS)
    return () => window.clearTimeout(handle)
  }, [])
  return idle
}
