import { isCurrentTeamContent, readTeamContentContext } from '../lib/team-content-context'
// What the stack does once a slide has landed (docs/navigation/overview.md §12):
// move focus and announce the screen — never mid-slide, and never by
// scrolling a clipped container.

export type SettleFocusSpec = {
  direction: 'forward' | 'back'
  // The layer that is now current.
  top: Element | null
  // Whether the screen that left held focus when the transition began. A
  // pop moves focus only then: a person tabbing through the retained list
  // must not lose their place because a detail above it closed.
  outgoingHadFocus: boolean
}

// React keeps the last screen mounted under display:none while a reused
// layer suspends. Its heading still has textContent. A native bar's sr-only
// heading, on the other hand, is intentionally available to screen readers.
const headingOf = (layer: Element | null): HTMLElement | null => {
  if (!layer) return null
  for (const heading of layer.querySelectorAll('h1')) {
    let node: HTMLElement | null = heading
    while (node && node !== layer) {
      if (node.hidden || node.style.display === 'none' || node.getAttribute('aria-hidden') === 'true') break
      node = node.parentElement
    }
    if (node === layer) return heading
  }
  return null
}

// A push focuses the new screen's heading; a pop focuses the retained
// screen's heading only if the popped screen held focus. Both use
// `preventScroll`, because a focus that scrolls is how the bounce was made.
export const settleFocus = ({ direction, top, outgoingHadFocus }: SettleFocusSpec): boolean => {
  if (direction === 'back' && !outgoingHadFocus) return false
  const heading = headingOf(top)
  if (!heading) return false
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
  heading.focus({ preventScroll: true })
  return true
}

export const layerHoldsFocus = (layer: Element | null, active: Element | null): boolean =>
  Boolean(layer && active && layer.contains(active))

// Before a push the active element is blurred explicitly, so a composer's
// soft keyboard closes as the screen leaves rather than because the outgoing
// layer happened to become inert.
export const blurBeforePush = (active: Element | null): void => {
  if (active instanceof HTMLElement && active !== document.body) active.blur()
}

export const ANNOUNCER_ATTRIBUTE = 'data-navigation-announcer'

const ANNOUNCE_DEBOUNCE_MS = 150
let cancelPending: (() => void) | null = null

// A sidebar swap, an interrupted slide or a destination without a heading
// may never announce a replacement. Retire the previous screen on departure.
export const clearScreenAnnouncement = (root: ParentNode = document): void => {
  cancelPending?.()
  const region = root.querySelector(`[${ANNOUNCER_ATTRIBUTE}]`)
  if (region?.textContent) region.textContent = ''
}

// The one polite live region announces the settled screen's heading. Two
// settles inside the debounce announce once, with the later title; an
// overlay announces through its own dialog semantics instead, never both.
export const announceScreen = (top: Element | null, root: ParentNode = document): void => {
  cancelPending?.()
  if (!top) return
  const context = readTeamContentContext()
  const pathname = top.getAttribute('data-phone-navigation-pathname')
  let observer: MutationObserver | undefined
  const publish = () => {
    if (!isCurrentTeamContent(context) || !top.isConnected
      || top.getAttribute('data-phone-navigation-pathname') !== pathname
      || !top.matches('[data-phone-navigation-layer="current"]:not([inert], [hidden])')) {
      cancel()
      return
    }
    const title = headingOf(top)?.textContent?.trim()
    // A route chunk or its first nested screen can outlast the slide. Only
    // observe a pending screen, and stop as soon as it lands or we leave.
    const Observer = top.ownerDocument.defaultView?.MutationObserver
    if (!title && Observer && top.querySelector('[data-route-loading], [data-skeleton]')) {
      if (!observer) {
        observer = new Observer(publish)
        observer.observe(top, { childList: true, subtree: true })
      }
      return
    }
    cancel()
    const region = root.querySelector(`[${ANNOUNCER_ATTRIBUTE}]`)
    if (region && title) region.textContent = title
  }
  const timer = setTimeout(publish, ANNOUNCE_DEBOUNCE_MS)
  const cancel = () => {
    clearTimeout(timer)
    observer?.disconnect()
    cancelPending = null
  }
  cancelPending = cancel
}
