import type { AuthorizedActionContext } from '@nessie/schemas'
import { T3_CATALOG_TOOL_OPERATIONS, projectT3CatalogToolResult } from '@nessie/schemas/t3-session/catalog'
import { readExecutorT3CatalogForTool } from './t3-session/catalog.js'
import type { CodingSessionToolResult } from './coding-session-tool-adapter.js'

export type T3CatalogToolServices = Parameters<typeof readExecutorT3CatalogForTool>[0]

/** Concrete tool ingress. No callback, HTTP proxy or caller-supplied authority. */
export async function callT3CatalogTool(deps: T3CatalogToolServices, actor: AuthorizedActionContext,
  name: string, args: unknown, options: { grantedScopes: ReadonlySet<string>; signal?: AbortSignal },
): Promise<CodingSessionToolResult> {
  const refused = (error: string): CodingSessionToolResult => ({
    content: [{ type: 'text', text: JSON.stringify({ error, retry: 'read_again' }) }], isError: true,
  })
  const operation = T3_CATALOG_TOOL_OPERATIONS.find(candidate => candidate.name === name)
  if (!operation) return refused('T3_CATALOG_TOOL_UNBOUND')
  if (!options.grantedScopes.has(operation.scope)) return refused('CODING_SESSION_TOOL_NOT_GRANTED')
  const query = operation.inputSchema.safeParse(args)
  if (!query.success) return refused('T3_CATALOG_TOOL_INPUT_INVALID')
  const signal = options.signal ?? AbortSignal.timeout(30_000)
  if (signal.aborted) return refused('CODING_SESSION_CALL_CANCELLED')
  try {
    const raw = await readExecutorT3CatalogForTool(deps, actor, query.data, signal)
    signal.throwIfAborted()
    const result = projectT3CatalogToolResult(operation.name, query.data, raw)
    return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: result.state !== 'available' }
  } catch {
    return refused(signal.aborted ? 'CODING_SESSION_CALL_CANCELLED' : 'T3_CATALOG_READ_UNAVAILABLE')
  }
}
