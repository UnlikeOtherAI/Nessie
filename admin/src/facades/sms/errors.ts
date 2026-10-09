import { ApiClientError } from '@nessie/client-core'

/** A generic payment/provider failure does not establish exhausted prepaid credit. */
export const isSmsCreditRefusal = (error: unknown): boolean => error instanceof ApiClientError
  && error.status === 402 && error.code === 'BILLING_SMS_INSUFFICIENT_CREDITS'
