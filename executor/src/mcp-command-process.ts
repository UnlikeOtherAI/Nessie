import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import type { CodingProcessControl } from './coding-session/process-control.js'

/** Capture the tree before EOF or an MCP cancellation can let its root exit and hide descendants. */
export const stopExecutorMcpProcessTree = async (
  transport: StdioClientTransport | undefined,
  control: CodingProcessControl,
): Promise<void> => {
  const pid = transport?.pid
  const identity = pid ? await control.identify(pid) : undefined
  if (pid && !identity) {
    await transport?.close()
    throw new Error('The local MCP process tree could not be identified for cancellation.')
  }
  const descendants = identity ? await control.descendants(identity) : []
  if (identity) await control.killTree(identity, descendants)
  for (const member of [...(identity ? [identity] : []), ...descendants]) {
    if ((await control.identify(member.pid))?.startedAt === member.startedAt) {
      throw new Error('A local MCP process survived command cancellation.')
    }
  }
}
