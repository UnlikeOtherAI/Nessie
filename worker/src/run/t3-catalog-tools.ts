import { zodToJsonSchema } from 'zod-to-json-schema'
import { callT3CatalogTool, type T3CatalogToolServices } from '@nessie/executor-manage'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CatalogOperation } from '@nessie/runtime'
import type { AgenticToolResult } from './tool-types.js'

/** Granted tool names are discovery snapshots. The real service reconsumes canonical method grants. */
export const t3CatalogOperations = (grantedToolIds: ReadonlySet<string>): CatalogOperation[] =>
  T3_CATALOG_TOOL_OPERATIONS.filter(operation => grantedToolIds.has(operation.name)).map(operation => ({
    capabilityId: 'coding-sessions', capabilityLabel: 'Coding sessions',
    capabilityBrief: 'Read admitted coding sessions on paired computers with original source identities.',
    groupId: 't3-catalog', groupLabel: 'Read T3 catalogs', summary: operation.method,
    descriptor: { toolName: operation.name, description: operation.description,
      inputSchema: { ...zodToJsonSchema(operation.inputSchema, { $refStrategy: 'none' }), type: 'object' } },
  }))

export async function executeT3CatalogTool(deps: T3CatalogToolServices, actor: AuthorizedActionContext,
  name: string, args: unknown, grantedToolIds: ReadonlySet<string>, grantedScopes: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<AgenticToolResult> {
  if (!grantedToolIds.has(name)) return {
    inputSummary: 'T3 catalog read', output: 'CODING_SESSION_TOOL_NOT_GRANTED', success: false,
  }
  const reply = await callT3CatalogTool(deps, actor, name, args,
    { grantedScopes, ...(signal ? { signal } : {}) })
  return { inputSummary: 'T3 catalog read', output: reply.content.map(part => part.text).join('\n'),
    success: !reply.isError }
}
