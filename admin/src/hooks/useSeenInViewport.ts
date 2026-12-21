import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * Whether an element has come into view yet. Once it has, the answer stays
 * true: this defers work until something is first looked at, it does not
 * track visibility.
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
}: { initiallySeen?: boolean; root?: RefObject<Element | null>; rootMargin?: string } = {}) => {
  const ref = useRef<T | null>(null)
  const [seen, setSeen] = useState(() => initiallySeen || typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    const node = ref.current
    if (seen || !node) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
    }, { root: root?.current, rootMargin })
    observer.observe(node)
    return () => observer.disconnect()
  }, [root, rootMargin, seen])

  // Keyboard focus can arrive before the observer reports the scroll.
  return [ref, seen, () => setSeen(true)] as const
}
