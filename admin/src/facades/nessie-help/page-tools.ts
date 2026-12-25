import { isAppPagePath } from '@nessie/schemas/app-pages'
import { NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL, type NessieHelpResult } from '@nessie/schemas/nessie-help'

/** One function an assistant may call. The browser's capability registry takes the same shape. */
export type HelpPageTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  pageIndependent?: boolean
  execute: (input: Record<string, unknown>) => unknown
}

export type HelpPageToolPorts = {
  read: (query: Record<string, string>) => Promise<NessieHelpResult>
  /** The app's language, for a caller that names none. */
  language: () => string
  /** Whether this app has a page there, and going to it as a pressed link does. */
  hasPage: (path: string) => boolean
  open: (path: string) => void
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined

/**
 * The help and the way to each page, for the page assistant and any browser
 * agent (WebMCP), on every page of the app, and for the assistant of the iOS and
 * Android apps: the same two verbs every Nessie agent has in chat (docs/standards/help-and-navigation.md).
 */
export const createHelpPageTools = (ports: HelpPageToolPorts): HelpPageTool[] => [{
  name: NESSIE_HELP_TOOL,
  description: 'Look up how to do something in Nessie and which page it is on: steps from the guide and pages to open. '
    + 'Call it before answering any how-to or where-is question about Nessie. query is a few English words for the '
    + 'task. language is the language the person writes in. section reads one section an answer named. '
    + 'With no arguments it lists every page and topic. It returns written instructions only.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {
    query: { type: 'string', maxLength: 300 }, language: { type: 'string', maxLength: 35 },
    section: { type: 'string', maxLength: 200 },
  } },
  annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
  pageIndependent: true,
  execute: async (input) => {
    const query = text(input.query)
    const section = text(input.section)
    return { status: 'observed', ...await ports.read({
      ...(query ? { query } : {}), ...(section ? { section } : {}), language: text(input.language) ?? ports.language(),
    }) }
  },
}, {
  name: NESSIE_OPEN_PAGE_TOOL,
  description: 'Take the person to another page of Nessie in this window. Use it when they ask to be taken, shown or '
    + `opened a page. page is an address from ${NESSIE_HELP_TOOL}, such as /admin/people.`,
  inputSchema: { type: 'object', additionalProperties: false, required: ['page'],
    properties: { page: { type: 'string', maxLength: 400 } } },
  annotations: { readOnlyHint: false, consequentialHint: false, untrustedContentHint: false },
  execute: (input) => {
    const page = text(input.page)
    if (!page || !isAppPagePath(page) || !ports.hasPage(page)) return { status: 'failed', error: 'unknown_page' }
    ports.open(page)
    return { status: 'executed', page }
  },
}]
