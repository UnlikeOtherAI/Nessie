const ignored = '[data-nessie-site-agent-ignore], [hidden], [inert], [aria-hidden="true"]'
const visible = (element: Element): boolean => element.getClientRects().length > 0 && !element.closest(ignored)
  && element.ownerDocument.defaultView?.getComputedStyle(element).visibility !== 'hidden'

/** Portalled overlays are part of the current page; a covered route is never an alternative read source. */
export const siteAgentPageRoots = (document: Document): Element[] => {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"], [role="listbox"]')]
    .filter((element) => visible(element) && !element.querySelector('[data-nessie-assistant-panel]'))
  const layer = (element: HTMLElement): number => {
    let highest = 0
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      highest = Math.max(highest, Number(document.defaultView?.getComputedStyle(node).zIndex) || 0)
    }
    return highest
  }
  dialogs.sort((left, right) => layer(left) - layer(right))
  return dialogs.length ? [dialogs[dialogs.length - 1]!] : [document.body]
}

export const siteAgentPageText = (snapshot: unknown): string => {
  if (typeof snapshot !== 'object' || !snapshot) return ''
  const value = snapshot as { text?: unknown; controls?: unknown }
  const text = typeof value.text === 'string' ? value.text : ''
  const controls: unknown[] = []
  const source = Array.isArray(value.controls) ? value.controls : []
  for (const control of source) {
    if (JSON.stringify([...controls, control]).length > 12_000) break
    controls.push(control)
  }
  const inventory = `Controls:\n${JSON.stringify({ controls, truncated: controls.length < source.length })}\n\nPage:\n`
  return inventory + text.slice(0, Math.max(0, 20_000 - inventory.length))
}
