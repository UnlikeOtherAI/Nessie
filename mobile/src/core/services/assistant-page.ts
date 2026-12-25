import { sha256 } from '@noble/hashes/sha2.js'
import { appPageAt } from '@nessie/schemas/app-pages'
import { createHelpPageTools } from '../../../../admin/src/facades/nessie-help/page-tools'
import { siteAgentRouteTemplate } from '../../../../admin/src/navigation/site-agent-template'
import { pathnameOf } from '../navigation/address'
import { fieldsOf, textOf, type Fields } from '../navigation/read'
import { matchSurface, surfaceParent } from '../navigation/surfaces'

type HelpTools = ReturnType<typeof createHelpPageTools>
export type HelpReads = Pick<Parameters<typeof createHelpPageTools>[0], 'read' | 'language'>

/** What became of one action, in the words of the assistant's round protocol. */
export type ActionOutcome = {
  status: 'observed' | 'dispatched' | 'failed' | 'outcome_unknown' | 'unsupported'
  value?: unknown
  error?: string
}

export type ActionName = 'help_show' | 'page_back' | 'page_tool_execute'
export type Action = { name: ActionName; arguments: Fields }

/** The longest answer of one function, as in a browser window (`capability-index.ts`). */
const MOST_RESULT = 32_000

const object = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: 'object', properties, required, additionalProperties: false })

/** A native screen has no controls to name, so the assistant gets these three and nothing that reads a page. */
const TOOLS: readonly { name: ActionName; description: string; inputSchema: Record<string, unknown> }[] = [
  { name: 'help_show', inputSchema: object({ mode: { enum: ['help', 'chat'] } }, []),
    description: 'Show this screen’s written help, or this conversation again. Not every screen has written help.' },
  { name: 'page_back', inputSchema: object({}, []),
    description: 'Go back to the screen before this one, as the app’s own Back does.' },
  { name: 'page_tool_execute',
    inputSchema: object({
      ref: { type: 'string', minLength: 1, maxLength: 80 },
      capabilityFingerprint: { type: 'string', pattern: '^[a-f0-9]{64}$' }, arguments: { type: 'object' },
    }, ['ref', 'capabilityFingerprint', 'arguments']),
    description: 'Run one of the functions listed as capabilities, by its ref and the fingerprint beside them.' },
]

export const isActionName = (name: string): name is ActionName => TOOLS.some(tool => tool.name === name)

/** The same text for the same value, whatever order its fields were written in. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const fields = value as Record<string, unknown>
  return `{${Object.keys(fields).sort().map(key => `${JSON.stringify(key)}:${canonical(fields[key])}`).join(',')}}`
}

const hex = (bytes: Uint8Array): string => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')

/** What every screen of the app offers. It never changes while the app runs, so neither does its fingerprint. */
const describe = (tools: HelpTools) => {
  const capabilities = tools.map(({ annotations, description, inputSchema, name }) =>
    ({ ref: name, name, description, inputSchema, annotations }))
  const named = { version: 1, status: 'ready', tools: TOOLS, native: capabilities, controls: [] }
  return { capabilities, fingerprint: hex(sha256(new TextEncoder().encode(canonical(named)))) }
}

/** What the screen is called in the app map, or what the nearest screen above it is called. */
const titleOf = (pathname: string): string => {
  const seen = new Set<string>()
  for (let path: string | undefined = pathname; path && !seen.has(path); path = surfaceParent(path)?.pathname) {
    const page = appPageAt(path)
    if (page) return page.name
    seen.add(path)
  }
  return 'Nessie'
}

/** Whether the assistant is offered at this address (`siteAgentOffersRoute` on the web). */
export const offersAssistant = (address: string): boolean => siteAgentRouteTemplate(pathnameOf(address)) !== null

/** The two help functions, with the way out of them that only the app has: its own navigation. */
export class AssistantTools {
  private readonly tools: HelpTools
  private readonly described: ReturnType<typeof describe>

  constructor(reads: HelpReads) {
    this.tools = createHelpPageTools({
      ...reads,
      hasPage: page => matchSurface(pathnameOf(page)) !== null,
      // Whoever runs the function opens the page, and says afterwards whether it opened.
      open: () => undefined,
    })
    this.described = describe(this.tools)
  }

  /** The open screen as the server hears of it: which one it is, and none of what it shows. */
  page(address: string, epoch: string, instanceId: string) {
    const pathname = pathnameOf(address)
    const routeTemplate = siteAgentRouteTemplate(pathname)
    return routeTemplate === null ? null : {
      epoch, instanceId, routeTemplate, title: titleOf(pathname), text: '', tools: TOOLS,
      capabilityFingerprint: this.described.fingerprint, capabilityStatus: 'ready' as const,
      capabilities: this.described.capabilities,
    }
  }

  /** Runs one of the two. `open` is the page the person asked for. The caller opens it. */
  async execute(input: Fields): Promise<ActionOutcome & { open?: string }> {
    const tool = this.tools.find(({ name }) => name === input.ref)
    if (!tool || input.capabilityFingerprint !== this.described.fingerprint) {
      return { status: 'failed', error: 'stale_capability' }
    }
    let value: Fields
    try {
      value = fieldsOf(await tool.execute(fieldsOf(input.arguments)))
    } catch {
      return { status: 'failed', error: 'help_unavailable' }
    }
    if (value.status === 'failed') return { status: 'failed', error: textOf(value.error) || 'failed' }
    if (value.status === 'executed') return { status: 'dispatched', value, open: textOf(value.page) }
    return JSON.stringify(value).length <= MOST_RESULT ? { status: 'observed', value }
      : { status: 'outcome_unknown', error: 'result_too_large' }
  }
}
