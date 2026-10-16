import { ApiClientError } from '@nessie/client-core'

/** Retrying the same read cannot restore a refused entitlement. */
export const commsReadAccessDenied = (query: { error: unknown; isError: boolean }): boolean =>
  query.isError && query.error instanceof ApiClientError && [401, 403, 404].includes(query.error.status)

/** A failed refresh keeps this query's rows only while access was not refused. */
export const retainCommsReadAfterError = (query: { data: unknown; error: unknown; isError: boolean }): boolean =>
  query.isError && query.data !== undefined && (!(query.error instanceof ApiClientError)
    || query.error.status >= 500 || query.error.status === 429)
