import type { CommsEndpointProvider, CommsMessage } from '@nessie/schemas'

/** Saved delivery evidence describes the failed attempt, never the team's current balance. */
export const smsBillingFailure = (message: CommsMessage, provider: CommsEndpointProvider) => {
  if (provider !== 'sms' || message.kind !== 'outbound' || message.deliveryState !== 'failed') return null
  if (message.deliveryErrorCode === 'BILLING_SMS_INSUFFICIENT_CREDITS') return 'smsCreditsNotSent' as const
  // Historical reservation failures did not distinguish shortages from unavailable billing.
  if (message.deliveryErrorCode === 'PREPAID_UNAVAILABLE') return 'smsBillingNotSent' as const
  return null
}
