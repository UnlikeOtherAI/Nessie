/** Machine-readable execution support. Observation never invents a working operation for an unsupported widget. */
export const SITE_AGENT_INPUT_SUPPORT = {
  text: ['click', 'fill'], search: ['click', 'fill'], email: ['click', 'fill'], url: ['click', 'fill'],
  tel: ['click', 'fill'], number: ['click', 'fill'], date: ['click', 'fill'], 'datetime-local': ['click', 'fill'],
  month: ['click', 'fill'], week: ['click', 'fill'], time: ['click', 'fill'], range: ['click', 'fill'], color: ['click', 'fill'],
  checkbox: ['click'], radio: ['click'], button: ['click'], submit: ['click'], reset: ['click'], image: ['click'],
  file: [], hidden: [], password: [],
} as const
export const SITE_AGENT_FILL_TYPES = new Set(Object.entries(SITE_AGENT_INPUT_SUPPORT)
  .filter(([, operations]) => (operations as readonly string[]).includes('fill')).map(([type]) => type))
export const SITE_AGENT_CONTROL_GAPS = [
  'contenteditable', 'file_input', 'canvas', 'open_shadow_root', 'frame',
] as const

export const siteAgentInputOperations = (type: string): ('click' | 'fill')[] =>
  type in SITE_AGENT_INPUT_SUPPORT ? [...SITE_AGENT_INPUT_SUPPORT[type as keyof typeof SITE_AGENT_INPUT_SUPPORT]] : []
