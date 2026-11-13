import { z } from 'zod'
import { boundCodingSessionTools, callCodingSessionTool,
  type CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Register only gateway-bound names. The schema lookup exposes the original
 * Effect JSON schema; the ordinary MCP SDK wrapper does not transcribe it into
 * a second Zod model. The common adapter still decodes every supplied argument.
 */
export const codingSessionTools = (gateway: CodingSessionToolGateway | undefined): McpToolDefinition[] => {
  const tools = boundCodingSessionTools(gateway)
  if (!tools.length) return []
  return [{
    name: 'nessie_coding_session_schema_get', title: 'Read coding session operation schema', effect: 'read',
    description: 'Read the original input schema, source operation, finite/stream kind and receipt requirement '
      + 'for one available coding session tool. Schema discovery grants no session or execution access.',
    inputSchema: { toolName: z.string().min(1).max(128) },
    run: async (context, input) => {
      const tool = tools.find(entry => entry.operation.name === input.toolName)
      if (!tool?.scopes.some(scope => context.scopes.includes(scope))) {
        requireScope(context.scopes, tool?.scope ?? 'coding_sessions_read')
      }
      if (!tool || !context.codingSessions?.boundTools.has(tool.operation.name)) {
        return { error: 'CODING_SESSION_OPERATION_UNBOUND' }
      }
      return { name: tool.operation.name, method: tool.operation.method,
        command: tool.operation.command ?? null, source: 't3', kind: tool.operation.kind,
        receipt: tool.operation.receipt, scopes: tool.scopes, inputPolicies: tool.operation.inputPolicies,
        annotations: tool.operation.annotations, inputSchema: tool.inputSchema }
    },
  }, ...tools.map(({ operation, description, scope }): McpToolDefinition => ({
    name: `nessie_${operation.name}`, title: `T3 ${operation.command ?? operation.method}`,
    description: description + ' Read nessie_coding_session_schema_get with toolName ' + operation.name
      + ' before supplying arguments. Plaintext secret answers are not supported by this tool.',
    effect: operation.annotations.readOnlyHint ? 'read' : 'write',
    inputSchema: { arguments: z.record(z.unknown()) },
    run: async (context, input) => {
      // Conditional methods authorize only after the original codec decodes input.
      if (operation.receipt !== 'conditional-refresh') requireScope(context.scopes, scope)
      return callCodingSessionTool(context.codingSessions, context.actorContext, operation.name, input.arguments,
        { grantedScopes: new Set(context.scopes) })
    },
    returnsMcpResult: true,
  }))]
}
