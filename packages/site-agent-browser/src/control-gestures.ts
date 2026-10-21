/** Owners declare secondary gestures explicitly; the SDK never reads framework event internals. */
export const SITE_AGENT_GESTURES = ['primary', 'double', 'context'] as const
export const SITE_AGENT_MODIFIERS = ['shift', 'control', 'meta'] as const
export type SiteAgentGesture = typeof SITE_AGENT_GESTURES[number]
export type SiteAgentModifier = typeof SITE_AGENT_MODIFIERS[number]
export type SiteAgentClick = {
  gesture?: SiteAgentGesture
  modifiers?: Partial<Record<SiteAgentModifier, boolean>>
}
const NESTED_CONTROL = 'button, a, input, select, textarea, summary, label, [contenteditable], '
  + '[tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="tab"], '
  + '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], '
  + '[role="radio"], [role="option"], [role="combobox"], [role="textbox"], [role="searchbox"], '
  + '[role="slider"], [role="spinbutton"], [role="switch"], [role="treeitem"], '
  + '[data-nessie-site-agent-gestures]'

export const readSiteAgentClick = (args: Record<string, unknown>): ({ ref: string } & SiteAgentClick) | null => {
  if (Object.keys(args).some((key) => !['ref', 'gesture', 'modifiers'].includes(key))
    || typeof args.ref !== 'string' || !args.ref.length || args.ref.length > 80
    || (args.gesture !== undefined && !SITE_AGENT_GESTURES.includes(args.gesture as SiteAgentGesture))) return null
  if (args.modifiers !== undefined) {
    if (!args.modifiers || typeof args.modifiers !== 'object' || Array.isArray(args.modifiers)
      || Object.entries(args.modifiers).some(([key, value]) =>
        !SITE_AGENT_MODIFIERS.includes(key as SiteAgentModifier) || typeof value !== 'boolean')) return null
  }
  return args as { ref: string } & SiteAgentClick
}

export const siteAgentControlGestures = (element: Element): SiteAgentGesture[] => {
  const declared = (element.getAttribute('data-nessie-site-agent-gestures') ?? '').split(/\s+/)
  return SITE_AGENT_GESTURES.filter((gesture) => declared.includes(gesture)
    || (gesture === 'primary' && !element.hasAttribute('data-nessie-site-agent-context-only')))
}
export const siteAgentControlModifiers = (element: Element): SiteAgentModifier[] => {
  const declared = (element.getAttribute('data-nessie-site-agent-modifiers') ?? '').split(/\s+/)
  return SITE_AGENT_MODIFIERS.filter((modifier) => declared.includes(modifier))
}

/** Return a browser-hit-tested point on the target, avoiding nested controls with their own actions. */
export const siteAgentTargetPoint = (element: HTMLElement, document: Document): { x: number; y: number } | null => {
  const rect = element.getBoundingClientRect()
  const left = Math.max(0, rect.left); const top = Math.max(0, rect.top)
  const right = Math.min(document.documentElement.clientWidth, rect.right)
  const bottom = Math.min(document.documentElement.clientHeight, rect.bottom)
  if (right <= left || bottom <= top) return null
  for (const fy of [0.5, 0.1, 0.9]) for (const fx of [0.5, 0.1, 0.9]) {
    const x = left + (right - left) * fx; const y = top + (bottom - top) * fy
    const hit = document.elementFromPoint(x, y)
    if (!hit || (hit !== element && !element.contains(hit))) continue
    const owner = hit.closest(NESTED_CONTROL)
    if (!owner || owner === element || !element.contains(owner)) return { x, y }
  }
  return null
}

/** Find a real point in a context-only background without targeting a descendant row's menu. */
export const siteAgentContextPoint = siteAgentTargetPoint
