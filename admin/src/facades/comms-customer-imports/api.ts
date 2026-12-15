import {
  CommsCustomerImportBatchSchema,
  CommsCustomerImportChoiceSchema,
  CommsCustomerImportCreateSchema,
  CommsCustomerImportExecuteSchema,
  CommsCustomerImportMappingBodySchema,
  CommsCustomerImportPeopleSchema,
  CommsCustomerImportRetrySchema,
  CommsCustomerImportSelectionSchema,
  CommsCustomerImportSourcesSchema,
  type CommsCustomerImportChoice,
  type CommsCustomerImportCreate,
  type CommsCustomerImportMapping,
  type CommsCustomerImportSelection,
} from '@nessie/schemas'
import { ApiClientError, type ApiClient } from '@nessie/client-core'

const ROOT = '/api/v1/comms/customer-imports'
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
    /** Reads the next pages of another service; repeated until the batch is no longer `reading`. */
    continueReading: (id: string) => post(id, 'read'),
    /** Chooses the table, asks for a column mapping and checks every row, as far as it can unaided. */
    prepare: (id: string) => post(id, 'prepare'),
    /** The staged people after `afterOrdinal`, for the review before anything is written. */
    people: async (id: string, afterOrdinal = 0) => CommsCustomerImportPeopleSchema.parse(await api.get(
      `${batchPath(id)}/people?${new URLSearchParams({ afterOrdinal: String(afterOrdinal) })}`,
    )),
    /** Which rows are added and the list they join. */
    choose: async (id: string, choice: CommsCustomerImportChoice) =>
      CommsCustomerImportBatchSchema.parse(await api.put(
        `${batchPath(id)}/choice`, CommsCustomerImportChoiceSchema.parse(choice),
      )),
    confirm: (id: string) => post(id, 'confirm'),
    execute: (id: string, mappingHash: string) =>
      post(id, 'execute-next-page', CommsCustomerImportExecuteSchema.parse({ mappingHash })),
    retryRow: (id: string, mappingHash: string, ordinal: number) =>
      post(id, 'retry-row', CommsCustomerImportRetrySchema.parse({ mappingHash, ordinal })),
    cancel: (id: string) => post(id, 'cancel'),
  }
}

export const customerImportIssuesPath = (id: string) => `${batchPath(id)}/issues.csv`

const CANCEL_ATTEMPTS = 12
const CANCEL_WAIT_MS = 2500

/**
 * Cancels an import the person walked away from, so its staged contents are
 * erased now rather than at expiry. A request of theirs may still hold the
 * import for a few seconds; this asks again until it lets go, and gives up
 * quietly, because expiry erases the staging either way.
 */
export const cancelAbandonedImport = async (api: ApiClient, id: string): Promise<void> => {
  for (let attempt = 0; attempt < CANCEL_ATTEMPTS; attempt++) {
    try {
      await api.post(`${batchPath(id)}/cancel`, {})
      return
    } catch (failure) {
      const busy = failure instanceof ApiClientError && (failure.code === 'IMPORT_BUSY' || failure.code === 'IMPORT_LEASE_LOST')
      if (!busy) return
      await new Promise((resolve) => { window.setTimeout(resolve, CANCEL_WAIT_MS) })
    }
  }
}
