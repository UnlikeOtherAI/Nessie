import { createContext, useCallback, useContext, useRef, type ReactNode } from 'react'
import type { NewsletterVisibleBlock } from './newsletter-site-agent'

/** Elements are published by their renderer, never discovered by walking the preview frame. */
export type NewsletterSurfaces = { page: HTMLElement | null; blocks: Map<string, HTMLElement> }
const Context = createContext<NewsletterSurfaces | null>(null)
export const NewsletterSurfacesProvider = Context.Provider
export const useNewsletterSurfaces = (): NewsletterSurfaces => useRef<NewsletterSurfaces>({
  page: null, blocks: new Map(),
}).current
export const useNewsletterSurface = (id: string | null) => {
  const surfaces = useContext(Context)
  const previous = useRef<HTMLElement | null>(null)
  return useCallback((element: HTMLDivElement | null) => {
    if (!surfaces) return
    if (id === null) { surfaces.page = element; return }
    if (element) surfaces.blocks.set(id, element)
    else if (surfaces.blocks.get(id) === previous.current) surfaces.blocks.delete(id)
    previous.current = element
  }, [id, surfaces])
}
export const NewsletterBlockSurface = ({ children, id }: { children: ReactNode; id: string }) =>
  <div className="nl-agent-block" ref={useNewsletterSurface(id)}>{children}</div>

type Rect = { left: number; top: number; right: number; bottom: number }
const PROTECTED = '[data-nessie-private], [data-nessie-site-agent-ignore], [hidden], [inert], [aria-hidden="true"]'
const intersect = (a: Rect, b: Rect): Rect => ({
  left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom),
})
const positive = (rect: Rect) => rect.right > rect.left && rect.bottom > rect.top
const contains = (outer: Rect, inner: Rect) => outer.left <= inner.left && outer.top <= inner.top
  && outer.right >= inner.right && outer.bottom >= inner.bottom

/** The window an element is seen through in its own viewport: the viewport and every clipping ancestor. */
const clipOf = (element: HTMLElement): Rect | null => {
  const window = element.ownerDocument.defaultView
  if (!window || !element.isConnected || element.closest(PROTECTED)) {
    return null
  }
  let rect: Rect = { left: 0, top: 0, right: element.ownerDocument.documentElement.clientWidth,
    bottom: element.ownerDocument.documentElement.clientHeight }
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return null
    if (node !== element && /(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) {
      rect = intersect(rect, node.getBoundingClientRect())
    }
  }
  return rect
}

/** Pixel clipping in the element's own viewport, never responsive/device classification. */
const visibleRect = (element: HTMLElement): Rect | null => {
  const clip = clipOf(element)
  const rect = clip ? intersect(element.getBoundingClientRect(), clip) : null
  return rect && positive(rect) ? rect : null
}

/**
 * Whether a block taller than the window it is seen through fills that
 * window from top to bottom and is in it side to side: such a block is never
 * wholly in view, and filling the view is as much of it as a person sees.
 */
const fills = (whole: Rect, window: Rect) => whole.top <= window.top + 0.5 && whole.bottom >= window.bottom - 0.5
  && whole.left >= window.left - 0.5 && whole.right <= window.right + 0.5

/**
 * Return geometry only for a renderer-owned element through its visible owning
 * preview frame. `fullyVisible` asks for one wholly in view, or — taller than
 * the preview — one that fills it.
 */
export const newsletterSurfaceGeometry = (
  element: HTMLElement, root: HTMLElement, fullyVisible = false,
): string | null => {
  const local = visibleRect(element)
  const parent = visibleRect(root)
  if (!local || !parent) return null
  const own = element.getBoundingClientRect()
  const tall = fullyVisible && !contains(local, own)
  if (tall && !fills(own, clipOf(element)!)) return null
  const frame = element.ownerDocument.defaultView?.frameElement
  if (!(frame instanceof root.ownerDocument.defaultView!.HTMLElement) || !root.contains(frame)) return null
  const frameRect = visibleRect(frame)
  if (!frameRect || !frame.clientWidth || !frame.clientHeight) return null
  const bounds = frame.getBoundingClientRect()
  const x = bounds.width / frame.clientWidth
  const y = bounds.height / frame.clientHeight
  const projected = { left: bounds.left + local.left * x, top: bounds.top + local.top * y,
    right: bounds.left + local.right * x, bottom: bounds.top + local.bottom * y }
  const mapped = intersect(intersect(projected, frameRect), parent)
  // What shows inside the frame must show whole through it: a tall block's view is clipped by the frame alone.
  if (fullyVisible && !contains(mapped, projected)) return null
  return positive(mapped) ? JSON.stringify([local, mapped]) : null
}
export const visibleNewsletterBlocks = (surfaces: NewsletterSurfaces, root: HTMLElement): NewsletterVisibleBlock[] =>
  [...surfaces.blocks].flatMap(([id, element]) => {
    // A block's props can hold text rendered by a protected descendant. Refuse
    // the whole block rather than exporting its unredacted backing props.
    if (element.querySelector(PROTECTED)) return []
    const geometry = newsletterSurfaceGeometry(element, root, true)
    return geometry ? [{ id, geometry }] : []
  })

export const newsletterEditing = (surfaces: NewsletterSurfaces, root: HTMLElement): boolean => {
  const active = [root.ownerDocument.activeElement, surfaces.page?.ownerDocument.activeElement]
  return active.some((element) => {
    // A frame retains activeElement after focus moves into the agent drawer.
    // Only the document that currently owns focus can have an active editor.
    if (!element?.ownerDocument.hasFocus()) return false
    if (element.closest('[contenteditable="true"]')) return true
    const textEntry = element.matches('textarea, input:not([type]), input[type="text"], input[type="url"], '
      + 'input[type="email"], input[type="number"], input[type="search"], input[type="tel"]')
    return textEntry && !!element.closest('.nl-builder-fields')
  })
}
