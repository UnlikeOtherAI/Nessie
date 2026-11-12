import { callT3CatalogTool, type T3CatalogToolServices } from '@nessie/executor-manage'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

export const t3CatalogTools = (deps?: T3CatalogToolServices): McpToolDefinition[] => deps
  ? T3_CATALOG_TOOL_OPERATIONS.map((operation): McpToolDefinition => ({
    name: `nessie_${operation.name}`, title: `T3 catalog ${operation.method}`,
    description: operation.description, effect: 'read', inputSchema: { query: operation.inputSchema },
    returnsMcpResult: true,
    run: async (context, input) => {
      requireScope(context.scopes, operation.scope)
      return callT3CatalogTool(deps, context.actorContext, operation.name, input.query,
        { grantedScopes: new Set(context.scopes) })
    },
  })) : []
