import { ApiClientError } from '@nessie/client-core'
import { T3_CATALOG_PAGE_BRIDGE_MAX_BYTES, T3_CATALOG_TOOL_OPERATIONS, projectT3CatalogToolResult } from '@nessie/schemas/t3-session/catalog'
import { zodToJsonSchema } from 'zod-to-json-schema'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { T3CatalogTransport } from './catalog'

export type T3CatalogPageTarget = Readonly<{ executorId: string; environmentId: string }>
type Page = {
  targets: readonly T3CatalogPageTarget[]
  /** Mounted page/source visibility only. Server admission is authoritative. */
  current: (target: T3CatalogPageTarget) => boolean
}
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
// The shared projector owns the canonical 128 KiB ceiling. The existing page
// bridge has a smaller envelope budget; refuse explicitly before it overflows.
const PAGE_RESULT_BYTES = T3_CATALOG_PAGE_BRIDGE_MAX_BYTES

export const createT3CatalogSiteAgentCapabilities = (
  transport: T3CatalogTransport, page: Page,
): SiteAgentCapabilityDefinition[] => {
  const targets = page.targets.map(({ executorId, environmentId }) => ({ executorId, environmentId }))
  if (!targets.length) return []
  return T3_CATALOG_TOOL_OPERATIONS.map(operation => ({
    name: operation.name, description: operation.description,
    inputSchema: zodToJsonSchema(operation.inputSchema, { $refStrategy: 'none' }),
    annotations: { ...operation.annotations, consequentialHint: false, untrustedContentHint: true },
    execute: async (raw, { signal }) => {
      try {
        if (signal.aborted) return { state: 'unavailable', reason: 'page_retired' }
        if (bytes(raw) > 16_000) return { state: 'unavailable', reason: 'invalid_arguments' }
        const parsed = operation.inputSchema.safeParse(raw)
        if (!parsed.success) return { state: 'unavailable', reason: 'invalid_arguments' }
        const input = parsed.data
        const target = targets.find(item => item.executorId === input.executorId
          && item.environmentId === input.environmentId)
        if (!target || !page.current(target)) return { state: 'unavailable', reason: 'page_target_unavailable' }
        const current = () => !signal.aborted && page.current(target)
        try {
          const rawResult = await transport.read(input, { signal })
          if (!current()) return { state: 'unavailable', reason: 'page_retired' }
          const result = projectT3CatalogToolResult(operation.name, input, rawResult)
          return bytes(result) <= PAGE_RESULT_BYTES ? result
            : { state: 'unavailable', reason: 'page_result_too_large', limitBytes: PAGE_RESULT_BYTES }
        } catch (error) {
          if (!current()) return { state: 'unavailable', reason: 'page_retired' }
          if (error instanceof ApiClientError && [401, 403].includes(error.status)) return { state: 'denied' }
          return { state: 'unavailable', reason: 'catalog_read_failed' }
        }
      } catch {
        return { state: 'unavailable', reason: signal.aborted ? 'page_retired' : 'invalid_arguments' }
      }
    },
  }))
}
