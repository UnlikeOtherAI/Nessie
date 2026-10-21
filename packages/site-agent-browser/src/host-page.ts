import { isSiteAgentVisible } from './observer.js'

const OVERLAY_SELECTOR = 'dialog[open], [popover], [role="dialog"], [role="menu"], [role="listbox"]'

const overlayCandidate = (element: HTMLElement, document: Document): boolean =>
  isSiteAgentVisible(element)
  && !element.matches('[data-nessie-assistant-panel]')
  && !element.querySelector('[data-nessie-assistant-panel]')
  // Inline selection lists (the Finder's columns) are page content, not a foreground overlay.
  && (element.getAttribute('role') !== 'listbox'
    || ['absolute', 'fixed'].includes(document.defaultView?.getComputedStyle(element).position ?? ''))

const rectPoints = (element: Element, document: Document): { x: number; y: number }[] => {
  const rect = element.getBoundingClientRect()
  const width = document.documentElement.clientWidth
  const height = document.documentElement.clientHeight
  const left = Math.max(0, rect.left), right = Math.min(width, rect.right)
  const top = Math.max(0, rect.top), bottom = Math.min(height, rect.bottom)
  if (right <= left || bottom <= top) return []
  const x = (fraction: number) => left + (right - left) * fraction
  const y = (fraction: number) => top + (bottom - top) * fraction
  return ([[.5, .5], [.25, .25], [.75, .25], [.25, .75], [.75, .75]] as const)
    .map(([horizontal, vertical]) => ({ x: x(horizontal), y: y(vertical) }))
}

const overlayStackAt = (document: Document, candidates: Set<Element>, x: number, y: number): Element[] => {
  const stack: Element[] = []
  const seen = new Set<Element>()
  for (const hit of document.elementsFromPoint(x, y)) {
    // A nested menu belongs ahead of its dialog: walk from the painted node
    // outward rather than comparing z-index values from unlike stacking roots.
    for (let node: Element | null = hit; node; node = node.parentElement) {
      if (candidates.has(node) && !seen.has(node)) { stack.push(node); seen.add(node) }
    }
  }
  return stack
}

const foremostOverlay = (document: Document, overlays: HTMLElement[]): HTMLElement | null => {
  if (!overlays.length || typeof document.elementsFromPoint !== 'function') return null
  const candidates = new Set<Element>(overlays)
  const below = new Map<Element, Set<Element>>(overlays.map((element) => [element, new Set()]))
  const foregroundAtPoint = new Set<Element>()
  for (const subject of overlays) {
    for (const point of rectPoints(subject, document)) {
      const stack = overlayStackAt(document, candidates, point.x, point.y)
      const foreground = stack[0]
      if (!foreground) continue
      foregroundAtPoint.add(foreground)
      if (foreground !== subject) below.get(foreground)!.add(subject)
      for (let index = 0; index < stack.length; index++) {
        for (const covered of stack.slice(index + 1)) below.get(stack[index]!)!.add(covered)
      }
    }
  }

  const foremost = overlays.filter((element) => foregroundAtPoint.has(element)
    && !overlays.some((other) => other !== element && below.get(other)?.has(element)))
  return foremost.length === 1 ? foremost[0]! : null
}

/** Only return a foreground business overlay when browser hit testing establishes one unambiguous owner. */
export const siteAgentHostRoots = (document: Document): Element[] => {
  let overlays = [...document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)]
    .filter((element) => overlayCandidate(element, document))
  if (!overlays.length) return [document.body]
  if (typeof document.elementsFromPoint !== 'function') return []

  const openDialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]
  const supportsModalSelector = document.defaultView?.CSS?.supports('selector(:modal)') ?? false
  if (openDialogs.length && !supportsModalSelector) return []
  const modalDialogs = openDialogs.filter((dialog) => dialog.matches(':modal'))
  if (modalDialogs.length) {
    // A modal makes the rest of its document inert. Only its own subtree can
    // contribute nested overlays; establish the active modal by real paint order.
    const modal = foremostOverlay(document, modalDialogs)
    if (!modal) return []
    overlays = overlays.filter((element) => element === modal || modal.contains(element))
    if (!overlays.includes(modal)) return []
  }

  // Non-overlapping candidates, unavailable hit-testing, and contradictory paint evidence all fail closed.
  const foreground = foremostOverlay(document, overlays)
  return foreground ? [foreground] : []
}

/** URL values stay in this closure; only a new opaque epoch is emitted. */
export const watchSiteAgentPage = (document: Document, roots: () => readonly Element[], changed: () => void,
  pageAddress: () => string = () => document.location.href) => {
  const window = document.defaultView!
  let address = pageAddress()
  let root = roots()[0]
  const check = () => {
    const nextAddress = pageAddress()
    const nextRoot = roots()[0]
    if (address !== nextAddress || root !== nextRoot) {
      address = nextAddress; root = nextRoot; changed()
    }
  }
  const observer = new MutationObserver(check)
  observer.observe(document.body, { subtree: true, childList: true, attributes: true })
  const push = window.history.pushState
  const replace = window.history.replaceState
  const wrappedPush: History['pushState'] = function (...args) { push.apply(window.history, args); check() }
  const wrappedReplace: History['replaceState'] = function (...args) { replace.apply(window.history, args); check() }
  window.history.pushState = wrappedPush
  window.history.replaceState = wrappedReplace
  window.addEventListener('popstate', check)
  window.addEventListener('hashchange', check)
  document.addEventListener('toggle', check, true)
  document.addEventListener('close', check, true)
  return () => {
    observer.disconnect()
    window.removeEventListener('popstate', check)
    window.removeEventListener('hashchange', check)
    document.removeEventListener('toggle', check, true)
    document.removeEventListener('close', check, true)
    if (window.history.pushState === wrappedPush) window.history.pushState = push
    if (window.history.replaceState === wrappedReplace) window.history.replaceState = replace
  }
}
