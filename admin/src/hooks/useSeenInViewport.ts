import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * Whether an element has come into view yet. Once it has, the answer stays
 * true. Live previews can additionally track whether to keep refreshing a
 * mounted preview by opting into the fourth return value.
 *
 * A grid of a hundred previews would otherwise fetch every image when it
 * mounts, most of them for tiles below the fold that nobody scrolls to. Where
 * the browser has no `IntersectionObserver` (a test DOM) everything counts as
 * seen, so nothing waits for an observer that will never call.
 */
export const useSeenInViewport = <T extends Element>({
  initiallySeen = false,
  root,
  rootMargin,
  trackVisibility = false,
}: {
  initiallySeen?: boolean; root?: RefObject<Element | null>; rootMargin?: string; trackVisibility?: boolean
} = {}) => {
  const ref = useRef<T | null>(null)
  const [seen, setSeen] = useState(() => initiallySeen || typeof IntersectionObserver === 'undefined')
  const [nearby, setNearby] = useState(seen)
  const watch = !seen || trackVisibility

  useEffect(() => {
    const node = ref.current
    if (!watch || !node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
      if (trackVisibility && entries.length) setNearby(entries.at(-1)!.isIntersecting)
    }, { root: root?.current, rootMargin })
    observer.observe(node)
    return () => observer.disconnect()
  }, [root, rootMargin, trackVisibility, watch])

  // Keyboard focus can arrive before the observer reports the scroll.
  const reveal = () => {
    setSeen(true)
    if (trackVisibility) setNearby(true)
  }
  return [ref, seen, reveal, trackVisibility ? nearby : seen] as const
}
