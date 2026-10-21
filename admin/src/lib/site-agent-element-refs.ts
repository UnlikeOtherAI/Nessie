/** A semantic canvas may expose only the same clipped, rendered objects a person can currently see. */
export const siteAgentElementInView = (root: HTMLElement, element: Element, retainOffscreen = false): boolean => {
  if (!root.isConnected || !element.isConnected || !root.contains(element)
    || element.closest('[hidden], [inert], [aria-hidden="true"], '
      + '[data-nessie-private], [data-nessie-site-agent-ignore]')) return false
  // A public canvas does not authorize an object's private nested label or content.
  if (element !== root && element.querySelector('[data-nessie-private]')) return false
  let rect = element.getBoundingClientRect()
  if (element instanceof SVGElement && (rect.width === 0 || rect.height === 0)) {
    const path = element.matches('path') ? element : element.querySelector('path[stroke]')
    const stroke = path ? Number.parseFloat(getComputedStyle(path).strokeWidth) : 0
    const padding = Number.isFinite(stroke) ? Math.min(Math.max(stroke, 0), 20) / 2 : 0
    if (padding) rect = new DOMRect(rect.x - padding, rect.y - padding,
      rect.width + padding * 2, rect.height + padding * 2)
  }
  if (rect.width <= 0 || rect.height <= 0) return false
  let left = Math.max(0, rect.left), top = Math.max(0, rect.top)
  const viewport = root.ownerDocument.documentElement
  let right = Math.min(viewport.clientWidth, rect.right), bottom = Math.min(viewport.clientHeight, rect.bottom)
  for (let parent: Element | null = element; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false
    if (parent === root || /(auto|scroll|hidden|clip)/.test(style.overflow + style.overflowX + style.overflowY)) {
      rect = parent.getBoundingClientRect()
      left = Math.max(left, rect.left); top = Math.max(top, rect.top)
      right = Math.min(right, rect.right); bottom = Math.min(bottom, rect.bottom)
    }
  }
  return retainOffscreen ? siteAgentElementInView(root, root) : right > left && bottom > top
}

/** Opaque leases are minted by an explicit semantic inspection and never accept a guessed business id. */
export const createSiteAgentElementRefs = () => {
  const refs = new Map<string, { element: Element; attribute: string; id: string }>()
  return {
    clear: () => refs.clear(),
    observe: (element: Element, attribute: string): string => {
      const id = element.getAttribute(attribute)
      if (!id) throw new Error('site_agent_target_unavailable')
      const existing = [...refs].find(([, target]) => target.element === element
        && target.attribute === attribute && target.id === id)
      if (existing) return existing[0]
      const ref = crypto.randomUUID()
      if (refs.size >= 400) refs.delete(refs.keys().next().value!)
      refs.set(ref, { element, attribute, id })
      return ref
    },
    resolve: (root: HTMLElement | null, ref: unknown, attribute?: string,
      owner?: { attribute: string; id: string }): string | null => {
      const target = typeof ref === 'string' ? refs.get(ref) : undefined
      return root && target && (!attribute || attribute === target.attribute)
        && (!owner || target.element.getAttribute(owner.attribute) === owner.id)
        && target.element.getAttribute(target.attribute) === target.id
        && siteAgentElementInView(root, target.element, true) ? target.id : null
    },
  }
}
