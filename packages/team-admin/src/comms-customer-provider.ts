import type { CustomerImportProvider } from './comms-customer-import-provider.js'
import type {
  CommsCustomerProviderPage, CommsCustomerSummary, CommsLifecycleStages, CommsLifecycleSummary, NewsletterConsent,
  NewsletterConsentState,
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

/** How a person reached the team, where the CRM records it. */
export type CustomerRecordSource = 'inbound' | 'internal'

/** One interaction to log about a record: a message that reached the team. */
export type CustomerActivityInput = {
  recordId: string
  kind: 'message'
  direction: 'inbound'
  subject: string
  occurredAt: string
  externalRef: string
  reason: string
  idempotencyKey: string
}

export type CustomerNoteInput = {
  recordId: string
  title: string
  body: string
  reason: string
  idempotencyKey: string
}

/**
 * Provider calls always run under one identity: the current human's or
 * agent's, or the CRM identity a website chat names for its unattended capture.
 */
export type CustomerProvider = {
  /** Live typed import operations; optional for read-only test/custom adapters. */
  import?: CustomerImportProvider
  list(input: { query?: string; cursor?: string; limit: number }): Promise<CommsCustomerProviderPage>
  get(recordId: string): Promise<CustomerRecord | null>
  /**
   * Create one person. `source` (`inbound`, or `internal` for a Nessie
   * customer who wrote to Nessie Support) is written only where the CRM's
   * live schema holds that choice (DeepCRM's `standard_crm` person); `reason`
   * and `idempotencyKey` reach a CRM that records them.
   */
  create(input: {
    displayName: string
    email?: string
    source?: CustomerRecordSource
    reason?: string
    idempotencyKey?: string
  }): Promise<CommsCustomerSummary>
  /**
   * Log a timestamped interaction about one record; `externalRef` names it, so
   * logging it again updates the one activity. A CRM without activities leaves
   * it out.
   */
  logActivity?(input: CustomerActivityInput): Promise<void>
  /** Attach an untimed note to one record. A CRM without notes leaves it out. */
  addNote?(input: CustomerNoteInput): Promise<void>
  /** Live visible stage definitions, without reading or counting customer records. */
  lifecycleStages(): Promise<CommsLifecycleStages>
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
    /** The CRM's own error code when it named one (DeepCRM's `POLICY_DENIED`, `DUPLICATE_FOUND`, …). */
    public readonly upstreamCode?: string,
  ) {
    super(message)
  }
}
