import { RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import { executeRetainedImportTool } from '@nessie/executor-manage'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/** Existing MCP credential/team admission precedes these same-service adapters. */
export const retainedImportTools = (): McpToolDefinition[] => RETAINED_IMPORT_TOOL_OPERATIONS.map(operation => ({
  name: `nessie_${operation.name}`, title: operation.title, effect: operation.effect,
  description: operation.description + ' Finite result. Current recipient and selected team are checked on every call. '
    + 'Human verification, enrollment approval, native confirmation and lease tokens are unavailable to tools.',
  inputSchema: operation.inputSchema.shape,
  run: async (context, args) => {
    requireScope(context.scopes, operation.scope)
    const result = await executeRetainedImportTool({ prisma: context.prisma, actor: context.actorContext,
      humanAuthority: context.humanAuthority, name: operation.name, args })
    return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !result.ok }
  },
  returnsMcpResult: true,
}))
