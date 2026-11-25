import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { nativeInterfaceOwnsForeground } from '../../src/navigation/native-interface-foreground'

// Exercise the installed page-tool registry against the real menu mounted by the application.
export async function inspectMenu() {
  const tools = createPageTools({
    document, epoch: () => 'menu-fixture', roots: () => nativeInterfaceOwnsForeground() ? [] : siteAgentHostRoots(document),
    back: () => false, showHelp: () => false,
  })
  try {
    const snapshot = await tools.inspect()
    const value = snapshot.value as { capabilityFingerprint: string; capabilities: { name: string; ref: string }[] }
    const capability = value?.capabilities.find(tool => tool.name === 'sidebar_menu_inspect')
    if (!capability) return { status: 'unavailable' }
    return await tools.execute('page_tool_execute', {
      ref: capability.ref, capabilityFingerprint: value.capabilityFingerprint, arguments: {},
    })
  } finally {
    tools.dispose()
  }
}
