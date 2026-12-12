import { ApiClientError } from '@nessie/client-core'

/** A generic payment/provider failure does not establish exhausted prepaid credit. */
export const isSmsCreditRefusal = (error: unknown): boolean => error instanceof ApiClientError
  && error.status === 402 && error.code === 'BILLING_SMS_INSUFFICIENT_CREDITS'

/** UOA's SMS billing authorities are absent here, so the team's prepaid credits cannot be granted to an agent. */
export const isSmsPrepaidUnavailable = (error: unknown): boolean => error instanceof ApiClientError
  && error.status === 503 && (error.code === 'PREPAID_UNAVAILABLE' || error.code === 'UOA_BILLING_UNCONFIGURED')
