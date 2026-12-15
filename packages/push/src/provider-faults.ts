import { captureNodeFault } from '@nessie/error-reporting/node'
import type { PushFailure, PushResult } from './types.js'

type PushProvider = 'apns' | 'fcm' | 'webpush'
type ReportableFault = Extract<PushFailure, 'credentials' | 'payload'> | 'provider_outage'

/** Only controlled values enter the shared reporter. Its fingerprint TTL deduplicates across callers. */
export const reportPushProviderFault = (provider: PushProvider, fault: ReportableFault): void => {
  captureNodeFault(new Error(), {
    component: 'push',
    provider,
    phase: 'delivery',
    faultCode: fault,
    fingerprint: ['push', provider, fault],
  })
}

export class PushProviderConfigurationError extends Error {
  constructor(provider: PushProvider, message: string) {
    super(message)
    reportPushProviderFault(provider, 'credentials')
  }
}

export const pushFailure = (
  provider: PushProvider,
  failure: PushFailure,
  status: number,
  error: string,
): PushResult => {
  if (failure === 'credentials' || failure === 'payload') reportPushProviderFault(provider, failure)
  return { ok: false, status, deadToken: failure === 'dead_token', failure, error }
}
