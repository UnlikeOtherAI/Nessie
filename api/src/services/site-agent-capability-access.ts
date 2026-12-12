import type { SiteAgentChatInput } from '@nessie/schemas'

/** Browser dispatch revalidates scope and schema; this only selects invocation-local model tools. */
export const executableSiteAgentCapabilities = (page: SiteAgentChatInput['page']) => {
  if (!page.tools.some(tool => tool.name === 'page_tool_execute')) return []
  if (page.capabilityStatus === 'ready') return page.capabilities
  return page.capabilityStatus === 'truncated' ? page.capabilities.filter(tool => tool.scope) : []
}
