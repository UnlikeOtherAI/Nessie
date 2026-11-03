import { useEffect, useState } from 'react'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'

/**
 * Whether a pane is somewhere a person is: its element is in the document, on
 * the navigation layer on top. Only such a pane may announce a location.
 *
 * A navigation stage keeps a second, retained copy of a page rendering into a
 * container nothing shows (`navigation/NestedStage.tsx`), and a phone keeps a
 * covered layer mounted under the one pushed over it — the reader under the
 * editor. Either would announce the person a second time, as "2 tabs", at a
 * place they are not. An intersection observer is the signal that a detached
 * element was attached later; nothing else fires then.
 *
 * docs/standards/collaboration-presence.md
 */
export const usePanePresent = (element: HTMLElement | null): boolean => {
  const covered = useOverlayLayerCovered()
  const [connected, setConnected] = useState(() => element?.isConnected ?? false)
  useEffect(() => {
    if (!element) return undefined
    setConnected(element.isConnected)
    if (typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(() => setConnected(element.isConnected))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return connected && Boolean(element?.isConnected) && !covered
}
