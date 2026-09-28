/** A CRM record is identified in its selected UOA organisation/team authority. */
export type CustomerRecordKey = {
  provider: 'deepcrm' | 'hubspot'
  orgId: string
  teamId: string
  recordId: string
}

export type CustomerSummary = {
  key: CustomerRecordKey
  displayName: string
  companyLabel?: string
  lifecycle?: string
  ownerLabel?: string
  sourceVersion?: string
  fetchedAt: string
}

export type CustomerPage = {
  records: CustomerSummary[]
  nextCursor: string | null
}

/** Provider reads always run under the current human/agent identity. */
export type CustomerProvider = {
  list(input: { query?: string; cursor?: string; limit: number }): Promise<CustomerPage>
  get(recordId: string): Promise<CustomerSummary | null>
  create(input: { displayName: string; email?: string }): Promise<CustomerSummary>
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
