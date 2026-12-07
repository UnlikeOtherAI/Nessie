import { RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import { executeRetainedImportTool } from '@nessie/executor-manage'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/** Existing MCP credential/team admission precedes these same-service adapters. */
export const retainedImportTools = (): McpToolDefinition[] => RETAINED_IMPORT_TOOL_OPERATIONS.map(operation => ({
  name: `nessie_${operation.name}`, title: operation.title, effect: operation.effect,
  description: operation.description + ' Finite result. Current recipient and selected team are checked on every call. '
    + (operation.effect === 'delete' ? ' With read access, this returns the review where you can revoke as a signed-in person.' : '')
    + 'Human verification, enrollment approval, native confirmation and lease tokens are unavailable to tools.',
  inputSchema: operation.inputSchema.shape,
  run: async (context, args) => {
    const reviewOperation = operation.method === 'revokeGrant' ? 'retained_import_grant_get'
      : operation.method === 'revokeIssuer' ? 'retained_issuer_enrollment_get' : undefined
    if (reviewOperation && !context.scopes.includes(operation.scope)) {
      requireScope(context.scopes, 'coding_sessions_read')
      const review = await executeRetainedImportTool({ prisma: context.prisma, actor: context.actorContext,
        humanAuthority: context.humanAuthority, name: reviewOperation, args })
      const result = review.ok && 'reviewPath' in review.data
        ? { ok: false, error: 'RETAINED_REVOCATION_REVIEW_REQUIRED', outcome: 'not_dispatched',
          reviewPath: review.data.reviewPath }
        : review
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: true }
    }
    requireScope(context.scopes, operation.scope)
    const result = await executeRetainedImportTool({ prisma: context.prisma, actor: context.actorContext,
      humanAuthority: context.humanAuthority, name: operation.name, args })
    return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !result.ok }
  },
  returnsMcpResult: true,
}))
