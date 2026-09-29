import type {
  CommsCustomerProviderPage, CommsCustomerSummary, CommsLifecycleSummary,
} from '@nessie/schemas'

/** Provider reads always run under the current human/agent identity. */
export type CustomerProvider = {
  list(input: { query?: string; cursor?: string; limit: number }): Promise<CommsCustomerProviderPage>
  get(recordId: string): Promise<CommsCustomerSummary | null>
  create(input: { displayName: string; email?: string }): Promise<CommsCustomerSummary>
  /**
   * Customers per lifecycle stage, in the CRM's own stage order and including
   * empty stages. A CRM that cannot count by stage throws `UNAVAILABLE`
   * rather than answering an estimate.
   */
  lifecycleSummary(): Promise<CommsLifecycleSummary>
  /**
   * Run once when a team owner or admin selects this CRM, as that person: make
   * the CRM ready for the mapping it was saved with, or refuse the save. A CRM
   * with nothing to prepare leaves it out.
   */
  prepare?(): Promise<void>
}

/** Lifecycle stages are counted one request each; a CRM with more is refused. */
export const MAX_LIFECYCLE_STAGES = 30


export class CustomerProviderError extends Error {
  override readonly name = 'CustomerProviderError'

  constructor(
    public readonly code: 'UNAVAILABLE' | 'UNAUTHORIZED' | 'INVALID_RESPONSE' | 'UPSTREAM_ERROR',
    message: string,
  ) {
    super(message)
  }
}
