import { useEffect, useRef, useState } from 'react'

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
export const useSeenInViewport = <T extends Element>() => {
  const ref = useRef<T | null>(null)
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    const node = ref.current
    if (seen || !node) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [seen])

  return [ref, seen] as const
}
