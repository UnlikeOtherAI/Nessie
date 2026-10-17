import type { McpToolResult } from '@nessie/mcp-client'
import { CustomerProviderError } from './comms-customer-provider.js'

export type DeepCrmObject = Record<string, unknown>
export const deepCrmObject = (value: unknown): DeepCrmObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as DeepCrmObject : null
export const deepCrmString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined
export const deepCrmToolErrorCode = (result: McpToolResult): string | undefined =>
  result.isError ? deepCrmString(deepCrmObject(result.structuredContent)?.code) : undefined
export const deepCrmToolPayload = (result: McpToolResult): DeepCrmObject => {
  const payload = deepCrmObject(result.structuredContent)
  if (result.isError) {
    const code = deepCrmString(payload?.code)
    throw new CustomerProviderError(code === 'NOT_FOUND' ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR',
      code ? `DeepCRM declined the customer operation (${code}).` : 'DeepCRM declined the customer operation.',
      undefined, code)
  }
  if (!payload) throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned no structured result.')
  return payload
}
