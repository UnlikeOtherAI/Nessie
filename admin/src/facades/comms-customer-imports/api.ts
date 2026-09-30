import {
  CommsCustomerImportBatchSchema,
  CommsCustomerImportCreateSchema,
  CommsCustomerImportExecuteSchema,
  CommsCustomerImportMappingBodySchema,
  CommsCustomerImportRetrySchema,
  CommsCustomerImportSelectionSchema,
  CommsCustomerImportSourcesSchema,
  type CommsCustomerImportCreate,
  type CommsCustomerImportMapping,
  type CommsCustomerImportSelection,
} from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'

const ROOT = '/api/comms/customer-imports'
const batchPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`

/** One schema-checked boundary for the person-authorized import dialog. */
export const customerImportApi = (api: ApiClient) => {
  const post = async (id: string, action: string, body: unknown = {}) =>
    CommsCustomerImportBatchSchema.parse(await api.post(`${batchPath(id)}/${action}`, body))
  return {
    sources: async (query = '', cursor: string | null = null) => {
      const search = new URLSearchParams({
        ...(query.trim() ? { query: query.trim() } : {}), ...(cursor ? { cursor } : {}),
      })
      return CommsCustomerImportSourcesSchema.parse(await api.get(`${ROOT}/sources?${search}`))
    },
    create: async (input: CommsCustomerImportCreate) =>
      CommsCustomerImportBatchSchema.parse(await api.post(ROOT, CommsCustomerImportCreateSchema.parse(input))),
    read: async (id: string, afterOrdinal = 0, limit = 25) =>
      CommsCustomerImportBatchSchema.parse(await api.get(
        `${batchPath(id)}?${new URLSearchParams({ afterOrdinal: String(afterOrdinal), limit: String(limit) })}`,
      )),
    preview: (id: string, input: CommsCustomerImportSelection) =>
      post(id, 'preview', CommsCustomerImportSelectionSchema.parse(input)),
    suggest: (id: string) => post(id, 'suggest'),
    mapping: async (id: string, mappings: CommsCustomerImportMapping[]) =>
      CommsCustomerImportBatchSchema.parse(await api.put(
        `${batchPath(id)}/mapping`, CommsCustomerImportMappingBodySchema.parse({ mappings }),
      )),
    validate: (id: string) => post(id, 'validate'),
    confirm: (id: string) => post(id, 'confirm'),
    execute: (id: string, mappingHash: string) =>
      post(id, 'execute-next-page', CommsCustomerImportExecuteSchema.parse({ mappingHash })),
    retryRow: (id: string, mappingHash: string, ordinal: number) =>
      post(id, 'retry-row', CommsCustomerImportRetrySchema.parse({ mappingHash, ordinal })),
    cancel: (id: string) => post(id, 'cancel'),
  }
}

export const customerImportIssuesPath = (id: string) => `${batchPath(id)}/issues.csv`
