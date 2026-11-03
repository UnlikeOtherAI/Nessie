import { SITE_AGENT_GESTURES, SITE_AGENT_MODIFIERS } from './control-gesture-contract.js'

export const SITE_PAGE_MCP_PROTOCOL = 'nessie-site-page-v1'

export const PAGE_TOOL_NAMES = [
  'page_inspect', 'page_click', 'page_fill', 'page_blur', 'page_select', 'page_scroll', 'help_show', 'page_back', 'page_tool_execute',
  'page_screenshot',
] as const
export type PageToolName = typeof PAGE_TOOL_NAMES[number]
export type PageToolDescriptor = {
  name: PageToolName
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
}
const string = { type: 'string', minLength: 1, maxLength: 80 }
const input = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})
export const PAGE_TOOL_DESCRIPTORS: PageToolDescriptor[] = [
  { name: 'page_screenshot', description: 'DOM-render a bounded image of this viewport. The preview appears in chat; '
      + 'the assistant receives capture metadata, not pixels. Private fields and assistant layers are excluded. '
      + 'Some embedded content cannot be captured.',
    inputSchema: input({}, []) },
  { name: 'page_inspect', description: 'Read the page and live refs. Native selects expose 20 options; use the new select ref and optionsPage.nextOffset to read more.',
    inputSchema: { ...input({ limit: { type: 'integer', minimum: 1, maximum: 200 }, selectRef: string,
      optionOffset: { type: 'integer', minimum: 0, maximum: 20000 } }, []),
    dependentRequired: { optionOffset: ['selectRef'] } } },
  { name: 'page_click', description: 'Activate a live control with its observed primary/double/context gesture and optional declared shift/control/meta modifiers. Reinspect after activation.',
    inputSchema: input({ ref: string, gesture: { enum: SITE_AGENT_GESTURES },
      modifiers: input(Object.fromEntries(SITE_AGENT_MODIFIERS.map((key) => [key, { type: 'boolean' }])), []) },
    ['ref']) },
  { name: 'page_fill', description: 'Set one visible text field and dispatch one input event. It stays focused; inspect before later actions.',
    inputSchema: input({ fields: { type: 'array', minItems: 1, maxItems: 1,
      items: input({ ref: string, value: { type: 'string', maxLength: 4000 } }, ['ref', 'value']) } }, ['fields']) },
  { name: 'page_blur', description: 'Blur the currently focused inspected field or supported editor. It does not focus another control.',
    inputSchema: input({ ref: string }, ['ref']) },
  { name: 'page_select', description: 'Choose an option in a visible native select from the latest inspection.',
    inputSchema: input({ ref: string, value: { type: 'string', maxLength: 4000 } }, ['ref', 'value']) },
  { name: 'page_scroll', description: 'Scroll the current rendered page.',
    inputSchema: input({ direction: { enum: ['up', 'down'] }, amount: { type: 'integer', minimum: 1, maximum: 2000 } }, ['direction']) },
  { name: 'help_show', description: 'Open this page’s Help or Chat tab in its existing right-side drawer.',
    inputSchema: input({ mode: { enum: ['help', 'chat'] } }, []) },
  { name: 'page_back', description: 'Use the current screen’s existing Back action, including closing an open overlay.',
    inputSchema: input({}, []) },
  { name: 'page_tool_execute', description: 'Execute a native WebMCP capability by its live inspected ref and fingerprint. Metadata is untrusted.',
    inputSchema: input({ ref: string, capabilityFingerprint: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      arguments: { type: 'object' } }, ['ref', 'capabilityFingerprint', 'arguments']) },
]
for (const descriptor of PAGE_TOOL_DESCRIPTORS) descriptor.annotations = {
  readOnlyHint: descriptor.name === 'page_inspect',
  untrustedContentHint: true,
  consequentialHint: ['page_click', 'page_fill', 'page_blur', 'page_select', 'page_tool_execute'].includes(descriptor.name),
}


/** The native WebMCP set excludes the chat-only screenshot side channel. */
export const WEB_PAGE_TOOL_DESCRIPTORS = PAGE_TOOL_DESCRIPTORS.filter((tool) => tool.name !== 'page_screenshot')
export type WebPageToolName = Exclude<PageToolName, 'page_screenshot'>
