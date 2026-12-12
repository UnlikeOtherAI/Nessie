/** Owners declare secondary gestures explicitly; the SDK never reads framework event internals. */
export const SITE_AGENT_GESTURES = ['primary', 'double', 'context'] as const
export const SITE_AGENT_MODIFIERS = ['shift', 'control', 'meta'] as const
export type SiteAgentGesture = typeof SITE_AGENT_GESTURES[number]
export type SiteAgentModifier = typeof SITE_AGENT_MODIFIERS[number]
export type SiteAgentClick = {
  gesture?: SiteAgentGesture
  modifiers?: Partial<Record<SiteAgentModifier, boolean>>
}
