import type { CustomerImportProvider } from './customer-import/provider.js'
import type {
  CommsCustomerProviderPage, CommsCustomerSummary, CommsLifecycleSummary, NewsletterConsent, NewsletterConsentState,
} from '@nessie/schemas'

/**
 * One record as the CRM answers it to this person: what the screens show and,
 * where the CRM holds it, the person's marketing consent
 * (docs/standards/newsletter-signup-forms.md → "Consent"). Absent consent is the CRM's
 * default, `not_confirmed`.
 */
export type CustomerRecord = CommsCustomerSummary & { marketingConsent?: NewsletterConsent }

/**
 * The outcome of asking the CRM to merge two records
 * (contact-identities/merge.md §4). A refusal the CRM names — an approval it
 * wants first, or a policy that denies it — is an answer, not an error; a
 * failure to answer at all throws `CustomerProviderError`.
 */
export type CustomerRecordMergeOutcome =
  | { state: 'done'; ref: string }
  | { state: 'approval_required'; error: string }
  | { state: 'denied'; error: string }

export type CustomerRecordUnmergeOutcome =
  | { state: 'restored' }
  | { state: 'conflicts'; conflicts: Array<{ kind: string; attribute?: string }> }

/** Provider reads always run under the current human/agent identity. */
export type CustomerProvider = {
  /** Live typed import operations; optional for read-only test/custom adapters. */
  import?: CustomerImportProvider
  list(input: { query?: string; cursor?: string; limit: number }): Promise<CommsCustomerProviderPage>
  get(recordId: string): Promise<CustomerRecord | null>
  create(input: { displayName: string; email?: string }): Promise<CommsCustomerSummary>
  /**
   * Customers per lifecycle stage, in the CRM's own stage order and including
   * empty stages. A CRM that cannot count by stage throws `UNAVAILABLE`
   * rather than answering an estimate.
   */
  lifecycleSummary(): Promise<CommsLifecycleSummary>
  /**
   * Records whose email or phone equals the given normalised value exactly, at
   * most ten. A mapping the CRM lacks (DeepCRM without a phone attribute)
   * answers an empty list, never an error.
   */
  findByIdentity(input: { email?: string; phone?: string }): Promise<CommsCustomerSummary[]>
  /** One page of the records in a lifecycle stage, by the provider's cursor. */
  listByLifecycle(input: { stage: string; cursor?: string; limit: number }): Promise<
    CommsCustomerProviderPage & { total: number | null }
  >
  /** Merge `mergedId` into `survivorId` in the CRM. */
  mergeRecords(input: { survivorId: string; mergedId: string; reason: string }): Promise<CustomerRecordMergeOutcome>
  /** Undo a merge by its reference; null when the provider cannot undo one. */
  unmergeRecords(input: { ref: string; reason: string }): Promise<CustomerRecordUnmergeOutcome | null>
  /**
   * Run once when a team owner or admin selects this CRM, as that person: make
   * the CRM ready for the mapping it was saved with, or refuse the save. A CRM
   * with nothing to prepare leaves it out.
   */
  prepare?(): Promise<void>
  /**
   * Sets a person's marketing consent as the colleague asking (`manual`),
   * keyed by the address the CRM holds it under. Absent where the CRM cannot
   * hold consent.
   */
  setConsent?(input: {
    at: string; email: string; reason: string | null; recordId: string; state: NewsletterConsentState
  }): Promise<void>
}

/** Lifecycle stages are counted one request each; a CRM with more is refused. */
export const MAX_LIFECYCLE_STAGES = 30

/** At most this many records answer one identity lookup. */
export const FIND_BY_IDENTITY_LIMIT = 10

export class CustomerProviderError extends Error {
  override readonly name = 'CustomerProviderError'

  constructor(
    public readonly code: 'UNAVAILABLE' | 'UNAUTHORIZED' | 'INVALID_RESPONSE' | 'UPSTREAM_ERROR',
    message: string,
    public readonly upstreamStatus?: number,
  ) {
    super(message)
  }
}
