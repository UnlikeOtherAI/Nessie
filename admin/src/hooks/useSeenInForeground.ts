import { useEffect, useRef, type RefObject } from 'react'

/** How much of an element must be inside the viewport before it counts as seen. */
const DEFAULT_SEEN_RATIO = 0.5

/**
 * Calls `onSeen` when an element is on screen in front of the person: enough
 * of it inside the viewport, in a page that is not in the background. It calls
 * again each time that becomes true, so a caller that acts once keeps its own
 * record of having acted — and decides for itself whether a failure retries.
 *
 * `useSeenInViewport` answers a different question (has this ever been
 * scrolled to, so its picture may load); this one is for a receipt, which a
 * background tab must not give.
 */
export const useSeenInForeground = <T extends Element>(
  ref: RefObject<T | null>,
  options: { enabled: boolean; onSeen: () => void; ratio?: number },
): void => {
  const { enabled, ratio = DEFAULT_SEEN_RATIO } = options
  const onSeen = useRef(options.onSeen)
  useEffect(() => {
    onSeen.current = options.onSeen
  }, [options.onSeen])

  useEffect(() => {
    const element = ref.current
    if (!enabled || !element || typeof IntersectionObserver === 'undefined') return undefined
    let intersecting = false
    const report = (): void => {
      if (intersecting && document.visibilityState === 'visible') onSeen.current()
    }
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = Boolean(entry?.isIntersecting && entry.intersectionRatio >= ratio)
      report()
    }, { threshold: ratio })
    observer.observe(element)
    document.addEventListener('visibilitychange', report)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', report)
    }
  }, [enabled, ratio, ref])
}
