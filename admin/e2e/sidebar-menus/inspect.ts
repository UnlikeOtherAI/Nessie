import { createPageTools, siteAgentHostRoots, type SiteAgentResult } from '@nessie/site-agent-browser'

import { nativeInterfaceOwnsForeground } from '../../src/navigation/native-interface-foreground'

type InvokeMenuTool = (name: string, input?: Record<string, string>) => Promise<SiteAgentResult>

// Exercise the installed page-tool registry against the real menu mounted by the application.
const withMenuTools = async <T,>(run: (invoke: InvokeMenuTool) => Promise<T>): Promise<T> => {
  const tools = createPageTools({
    document, epoch: () => 'menu-fixture', roots: () => nativeInterfaceOwnsForeground() ? [] : siteAgentHostRoots(document),
    back: () => false, showHelp: () => false,
  })
  try {
    return await run(async (name, input = {}) => {
      const snapshot = await tools.inspect()
      const value = snapshot.value as { capabilityFingerprint: string; capabilities: { name: string; ref: string }[] }
      const capability = value?.capabilities.find(tool => tool.name === name)
      if (!capability) return { status: 'unsupported' }
      return tools.execute('page_tool_execute', {
        ref: capability.ref, capabilityFingerprint: value.capabilityFingerprint, arguments: input,
      })
    })
  } finally {
    tools.dispose()
  }
}

export const inspectMenu = () => withMenuTools(invoke => invoke('sidebar_menu_inspect'))

export const moveMailbox = (fromLabel: string, toLabel: string) => withMenuTools(async invoke => {
  const observed = await invoke('sidebar_order_inspect')
  const { rows } = observed.value as { rows?: { label: string; ref: string }[] }
  const from = rows?.find(row => row.label === fromLabel)
  const to = rows?.find(row => row.label === toLabel)
  if (!from || !to) throw new Error('The mailbox reorder tool could not see both rows')
  return invoke('sidebar_order_move', { ref: from.ref, toRef: to.ref })
})
