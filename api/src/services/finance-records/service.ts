/**
 * Internal W07a boundary. No current source proves an authorised selected-team
 * receivables population; this function performs no financial or provider read.
 * See docs/testing/finance-records.md before replacing this boundary.
 */
export type FinanceRecordsReadPrerequisite =
  | 'exclusive_team_books_binding_missing'
  | 'current_finance_read_admission_missing'
  | 'provider_contact_client_mapping_missing'
  | 'canonical_economic_identity_missing'
  | 'versioned_component_reader_missing'

export type FinanceRecordsReadComponent =
  | 'principal' | 'correction' | 'payment' | 'credit' | 'dispute' | 'association' | 'economicIdentity'

/** Absence of a reader is neither an authorised empty population nor a denial. */
export type FinanceRecordsReadUnavailable = {
  readonly contractVersion: 1
  readonly surface: 'internal_machine_interface'
  readonly status: 'unavailable'
  readonly reason: 'authoritative_receivables_reader_missing'
  readonly authorization: 'not_evaluated'
  readonly sources: {
    readonly native: {
      readonly status: 'unsupported'
      readonly reason: 'native_issued_records_missing'
    }
    readonly xero: {
      readonly status: 'unavailable'
      readonly reason: 'exclusive_team_books_binding_missing'
      readonly missingPrerequisites: readonly FinanceRecordsReadPrerequisite[]
    }
  }
  readonly coverage: Readonly<Record<FinanceRecordsReadComponent, 'not_observed'>>
  readonly provenance: {
    readonly kind: 'not_observed'
    readonly bindingGeneration: null
    readonly sourceVersion: null
    readonly providerAsOf: null
    readonly observedAt: null
    readonly knownAt: null
  }
  readonly records: null
  readonly exactOutstanding: null
  readonly scheduleInput: null
}

/**
 * Takes no actor, credential, connection, claimed binding or provider payload.
 * JSON such as verified:true cannot supply the missing trusted contracts.
 * This is capability discovery only, with no human API, router or agent tool.
 */
export const getFinanceRecordsReadCapability = (): FinanceRecordsReadUnavailable => ({
  contractVersion: 1,
  surface: 'internal_machine_interface',
  status: 'unavailable',
  reason: 'authoritative_receivables_reader_missing',
  authorization: 'not_evaluated',
  sources: {
    native: { status: 'unsupported', reason: 'native_issued_records_missing' },
    xero: {
      status: 'unavailable',
      reason: 'exclusive_team_books_binding_missing',
      missingPrerequisites: [
        'exclusive_team_books_binding_missing',
        'current_finance_read_admission_missing',
        'provider_contact_client_mapping_missing',
        'canonical_economic_identity_missing',
        'versioned_component_reader_missing',
      ],
    },
  },
  coverage: {
    principal: 'not_observed', correction: 'not_observed', payment: 'not_observed',
    credit: 'not_observed', dispute: 'not_observed', association: 'not_observed', economicIdentity: 'not_observed',
  },
  provenance: {
    kind: 'not_observed', bindingGeneration: null, sourceVersion: null,
    providerAsOf: null, observedAt: null, knownAt: null,
  },
  records: null,
  exactOutstanding: null,
  scheduleInput: null,
})
