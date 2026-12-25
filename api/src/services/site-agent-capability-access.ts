import type { SiteAgentChatInput } from '@nessie/schemas'

/** Browser dispatch revalidates scope and schema; this only selects invocation-local model tools. */
export const executableSiteAgentCapabilities = (page: SiteAgentChatInput['page']) => {
  if (!page.tools.some(tool => tool.name === 'page_tool_execute')) return []
  if (page.capabilityStatus === 'ready') return page.capabilities
  return page.capabilityStatus === 'truncated' ? page.capabilities.filter(tool => tool.scope) : []
}

/** What a native app screen can offer: Nessie's own functions, and nothing that reads or touches a page. */
const SCREENLESS_TOOLS: ReadonlySet<string> = new Set(['help_show', 'page_back', 'page_tool_execute'])

/** The iOS and Android apps publish which screen is open and none of its content. */
export const isScreenlessSiteAgentPage = (tools: readonly { name: string }[]): boolean =>
  tools.length > 0 && tools.every(tool => SCREENLESS_TOOLS.has(tool.name))
