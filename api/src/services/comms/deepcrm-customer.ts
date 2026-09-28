import type { McpToolResult } from '@nessie/mcp-client'
import type {
  CommsCustomerKey as CustomerRecordKey,
  CommsCustomerProviderPage as CustomerPage,
  CommsCustomerSummary as CustomerSummary,
} from '@nessie/schemas'

import {
  CustomerProviderError,
  type CustomerProvider,
} from './customer-provider.js'

type JsonObject = Record<string, unknown>

const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject : null

const string = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

const toolPayload = (result: McpToolResult): JsonObject => {
  const payload = object(result.structuredContent)
  if (result.isError) {
    const code = string(payload?.code)
    throw new CustomerProviderError(
      code === 'NOT_FOUND' ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR',
      code ? `DeepCRM declined the customer operation (${code}).` : 'DeepCRM declined the customer operation.',
    )
  }
  if (!payload) throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned no structured result.')
  return payload
}

const recordSummary = (
  value: unknown,
  key: Omit<CustomerRecordKey, 'recordId'>,
  fetchedAt: string,
): CustomerSummary => {
  const record = object(value)
  const id = string(record?.id)
  const displayName = string(record?.display_name)
  if (!id || !displayName) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid customer record.')
  }
  const data = object(record?.data)
  return {
    key: { ...key, recordId: id },
    displayName,
    ...(string(data?.company_name) ? { companyLabel: string(data?.company_name) } : {}),
    ...(string(data?.lifecycle) ? { lifecycle: string(data?.lifecycle) } : {}),
    ...(typeof record?.version === 'number' ? { sourceVersion: String(record.version) } : {}),
    fetchedAt,
  }
}

/**
 * The caller supplies a transport bound to the current principal. DeepCRM
 * applies its own live record visibility and redaction to every tool result.
 * No customer attributes are persisted by this adapter.
 */
export const createDeepCrmCustomerProvider = (input: {
  orgId: string
  teamId: string
  objectType: string
  displayNameAttribute: string
  emailAttribute?: string
  call: (tool: string, args: JsonObject) => Promise<McpToolResult>
  now?: () => Date
}): CustomerProvider => {
  const key = { provider: 'deepcrm' as const, orgId: input.orgId, teamId: input.teamId }
  const fetchedAt = (): string => (input.now ?? (() => new Date()))().toISOString()
  return {
    async list({ query, cursor, limit }): Promise<CustomerPage> {
      if (query?.trim()) {
        const payload = toolPayload(await input.call('crm_search', {
          query: query.trim(), object_types: [input.objectType], mode: 'keyword', limit,
        }))
        if (!Array.isArray(payload.hits)) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid search result.')
        }
        const at = fetchedAt()
        return {
          records: payload.hits.map((hit) => recordSummary(object(hit)?.record, key, at)),
          nextCursor: null,
        }
      }
      const payload = toolPayload(await input.call('crm_records_query', {
        object_type: input.objectType, cursor, limit,
      }))
      if (!Array.isArray(payload.records)) {
        throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM returned an invalid record page.')
      }
      const at = fetchedAt()
      return {
        records: payload.records.map((record) => recordSummary(record, key, at)),
        nextCursor: typeof payload.next_cursor === 'string' ? payload.next_cursor : null,
      }
    },
    async get(recordId): Promise<CustomerSummary | null> {
      try {
        const payload = toolPayload(await input.call('crm_record_get', { id: recordId }))
        return recordSummary(payload.record, key, fetchedAt())
      } catch (error) {
        if (error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED') return null
        throw error
      }
    },
    async create({ displayName, email }): Promise<CustomerSummary> {
      const payload = toolPayload(await input.call('crm_record_create', {
        object_type: input.objectType,
        data: {
          [input.displayNameAttribute]: displayName,
          ...(email && input.emailAttribute ? { [input.emailAttribute]: email } : {}),
        },
        reason: 'Created from Nessie Clients customer screen',
      }))
      return recordSummary(payload.record, key, fetchedAt())
    },
  }
}
