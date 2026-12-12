import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { T3CatalogQuerySchema, T3CatalogResultSchema, type T3CatalogQuery } from '@nessie/schemas/t3-session/catalog'
import { readTeamContentContext, runInAdmittedTeamContent, type TeamContentContext } from '../../../lib/team-content-context'

/** The existing directory GET, shared by its UI and page tools. No actor,
 * credentials, source grants or readiness flags are accepted from the caller.
 */
export const createT3CatalogTransport = (api: ApiClient, context: TeamContentContext = readTeamContentContext()) => ({
  read: (raw: T3CatalogQuery, options: { signal: AbortSignal }) => runInAdmittedTeamContent(context, async () => {
    const signal = AbortSignal.any([context.signal, options.signal])
    signal.throwIfAborted()
    const input = T3CatalogQuerySchema.parse(raw)
    const params = new URLSearchParams({ executorId: input.executorId,
      environmentId: input.environmentId, view: input.view })
    if (input.threadId !== undefined) params.set('threadId', input.threadId)
    if (input.cursor !== undefined) params.set('cursor', input.cursor)
    try {
      // ApiClient.get has no wire cancellation option. Retire both late success
      // and late failure locally; do not introduce an alternative fetch path.
      const result = await api.get(`/api/v1/executors/executor-sessions/catalog/t3?${params}`, T3CatalogResultSchema)
      if (result.state === 'available'
        && (result.executorId !== input.executorId || result.environmentId !== input.environmentId)) {
        throw new ApiClientError('Catalog response target mismatch.', 'INVALID_RESPONSE', 502)
      }
      return result
    } finally { signal.throwIfAborted() }
  }),
})
export type T3CatalogTransport = ReturnType<typeof createT3CatalogTransport>
