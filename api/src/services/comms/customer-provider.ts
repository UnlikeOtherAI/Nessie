import type { CommsCustomerProviderPage, CommsCustomerSummary } from '@nessie/schemas'

/** Provider reads always run under the current human/agent identity. */
export type CustomerProvider = {
  list(input: { query?: string; cursor?: string; limit: number }): Promise<CommsCustomerProviderPage>
  get(recordId: string): Promise<CommsCustomerSummary | null>
  create(input: { displayName: string; email?: string }): Promise<CommsCustomerSummary>
}

export class CustomerProviderError extends Error {
  override readonly name = 'CustomerProviderError'

  constructor(
    public readonly code: 'UNAVAILABLE' | 'UNAUTHORIZED' | 'INVALID_RESPONSE' | 'UPSTREAM_ERROR',
    message: string,
  ) {
    super(message)
  }
}
