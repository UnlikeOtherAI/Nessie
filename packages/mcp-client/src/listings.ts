import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { normaliseTools } from './discovery.js'
import { McpProtocolError } from './errors.js'
import { resultMeta } from './results.js'
import type { McpContentDiscovery, McpToolList } from './types.js'

export const collectionPage = (raw: Record<string, unknown>, key: string, operation: string): unknown[] => {
  if (!Array.isArray(raw[key])) throw new McpProtocolError(`${operation} response was not an array`)
  return raw[key] as unknown[]
}

type Request = (operation: string, send: (signal: AbortSignal, timeout: number) => Promise<Record<string, unknown>>,
  timeout: number) => Promise<Record<string, unknown>>
type Options = {
  timeoutMs?: number; maxPages?: number; maxEntries?: number; maxBytes?: number; resourceTemplatesOnly?: boolean
  toolsOnly?: boolean; throwOnFailure?: boolean
}

/** One deadline and finite evidence budget cover every page and every advertised collection. */
export const completeMcpMetadata = async (client: Client, request: Request,
  options: Options = {}): Promise<McpContentDiscovery> => {
  const result: McpContentDiscovery = { tools: [], resources: [], resourceTemplates: [], prompts: [],
    complete: false, error: null }
  const deadline = Date.now() + Math.min(options.timeoutMs ?? 15_000, 60_000)
  const maxPages = Math.min(options.maxPages ?? 32, 64), maxEntries = Math.min(options.maxEntries ?? 5000, 10_000)
  const maxBytes = Math.min(options.maxBytes ?? 2_000_000, 2_000_000)
  let pages = 0, entries = 0, bytes = 0
  const read = async (operation: string, key: string,
    send: (cursor: string | undefined, signal: AbortSignal, timeout: number) => Promise<Record<string, unknown>>,
    identityKey: string): Promise<unknown[]> => {
    const rows: unknown[] = [], cursors = new Set<string>(), identities = new Set<string>()
    let cursor: string | undefined, expectedCount: number | undefined
    do {
      const remaining = deadline - Date.now()
      if (remaining <= 0 || ++pages > maxPages) throw new McpProtocolError('Complete discovery budget exhausted')
      const raw = await request(operation, (signal, timeout) => send(cursor, signal, timeout), remaining)
      const page = collectionPage(raw, key, operation)
      bytes += Buffer.byteLength(JSON.stringify(raw), 'utf8')
      entries += page.length
      if (bytes > maxBytes || entries > maxEntries) throw new McpProtocolError('Complete discovery size exceeded')
      if (raw.total !== undefined) {
        if (!Number.isInteger(raw.total) || Number(raw.total) < 0
          || expectedCount !== undefined && raw.total !== expectedCount) {
          throw new McpProtocolError('Advertised collection count changed')
        }
        expectedCount = Number(raw.total)
      }
      for (const item of page) {
        const identity = item && typeof item === 'object' ? (item as Record<string, unknown>)[identityKey] : null
        if (typeof identity !== 'string' || !identity || identities.has(identity)) {
          throw new McpProtocolError('Advertised collection contains invalid or repeated identities')
        }
        identities.add(identity); rows.push(item)
      }
      if (raw.nextCursor !== undefined && (typeof raw.nextCursor !== 'string' || !raw.nextCursor)) {
        throw new McpProtocolError('Advertised collection cursor is invalid')
      }
      cursor = raw.nextCursor as string | undefined
      if (cursor && cursors.has(cursor)) throw new McpProtocolError('Advertised collection cursor repeated')
      if (cursor) cursors.add(cursor)
    } while (cursor)
    if (expectedCount !== undefined && expectedCount !== rows.length) {
      throw new McpProtocolError('Advertised collection count was incomplete')
    }
    return rows
  }
  try {
    const advertised = client.getServerCapabilities()
    if (!advertised && !options.toolsOnly) throw new McpProtocolError('Server advertisement is unavailable')
    if (!options.resourceTemplatesOnly && (options.toolsOnly || advertised?.tools !== undefined)) {
      const tools = await read('tools/list', 'tools', (cursor, signal, timeout) =>
        client.listTools(cursor ? { cursor } : undefined, { signal, timeout }), 'name')
      if (tools.some((tool) => !(tool as Record<string, unknown>).inputSchema)) {
        throw new McpProtocolError('Advertised tool schema is unavailable')
      }
      result.tools = normaliseTools({ tools: tools as Record<string, unknown>[] })
    }
    if (!options.toolsOnly && advertised?.resources !== undefined) {
      if (!options.resourceTemplatesOnly) result.resources = await read('resources/list', 'resources',
        (cursor, signal, timeout) => client.listResources(cursor ? { cursor } : undefined, { signal, timeout }), 'uri')
      result.resourceTemplates = await read('resources/templates/list', 'resourceTemplates', (cursor, signal, timeout) =>
        client.listResourceTemplates(cursor ? { cursor } : undefined, { signal, timeout }), 'uriTemplate')
    }
    if (!options.toolsOnly && !options.resourceTemplatesOnly && advertised?.prompts !== undefined) {
      result.prompts = await read('prompts/list', 'prompts',
      (cursor, signal, timeout) => client.listPrompts(cursor ? { cursor } : undefined, { signal, timeout }), 'name')
    }
    result.complete = true
  } catch (error) {
    if (options.throwOnFailure) throw error
    result.error = error instanceof Error ? error.message : String(error)
  }
  return result
}

/** Account refreshes read only template metadata, with the same complete-list budgets as public review. */
export const boundedResourceTemplates = async (client: Client, request: Request,
  options: Options = {}): Promise<unknown[]> => {
  const result = await completeMcpMetadata(client, request, { ...options, resourceTemplatesOnly: true })
  if (!result.complete) throw new McpProtocolError(result.error ?? 'Resource templates are unavailable')
  return result.resourceTemplates
}

/** Operational listing preserves first-page metadata and rejects incomplete snapshots before caching. */
export const completeMcpToolList = async (client: Client, request: Request,
  options: Options = {}): Promise<McpToolList> => {
  let meta: McpToolList['meta']
  let firstPage = true
  const result = await completeMcpMetadata(client, async (operation, send, remaining) => {
    const raw = await request(operation, send, remaining)
    if (firstPage) { meta = resultMeta(raw) ?? undefined; firstPage = false }
    return raw
  }, { ...options, toolsOnly: true, throwOnFailure: true })
  if (!result.complete) throw new McpProtocolError(result.error ?? 'Tool discovery is incomplete')
  return meta ? { tools: result.tools, meta } : { tools: result.tools }
}
