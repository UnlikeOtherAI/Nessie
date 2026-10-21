import { isSiteAgentVisible } from './observer.js'

/** Only the foremost visible business overlay is read while it covers the route. */
export const siteAgentHostRoots = (document: Document): Element[] => {
  const dialogs = [...document.querySelectorAll<HTMLElement>(
    'dialog[open], [popover], [role="dialog"], [role="menu"], [role="listbox"]',
  )]
    .filter((element) => isSiteAgentVisible(element)
      && !element.matches('[data-nessie-assistant-panel]')
      && !element.querySelector('[data-nessie-assistant-panel]')
      // Inline selection lists (the Finder's columns) are page content, not a foreground overlay.
      && (element.getAttribute('role') !== 'listbox'
        || ['absolute', 'fixed'].includes(document.defaultView?.getComputedStyle(element).position ?? '')))
  const layer = (element: HTMLElement) => {
    let highest = 0
    try {
      if (element.matches(':modal, :popover-open')) highest = 10_000_000_000
    } catch { /* Older engines still scope native open dialogs through their visible geometry. */ }
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      highest = Math.max(highest, Number(document.defaultView?.getComputedStyle(node).zIndex) || 0)
    }
    return highest
  }
  dialogs.sort((left, right) => layer(left) - layer(right))
  return dialogs.length ? [dialogs.at(-1)!] : [document.body]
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
