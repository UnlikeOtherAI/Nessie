import { ApiClientError } from '@nessie/client-core'

/** Read-only queries and the idempotent, exact-message read disposition may retry. Sends cannot. */
export const retryMailRead = (failureCount: number, error: unknown): boolean => failureCount < 2
  && error instanceof ApiClientError && error.code === 'PROVIDER_FAILED' && error.status === 502

export const mailReadRetryDelay = (attempt: number): number => 500 * (attempt + 1)
