import { captureNodeFault } from '@nessie/error-reporting/node'
import type { PushFailure, PushResult } from './types.js'

type PushProvider = 'apns' | 'fcm'
type ReportableFault = Extract<PushFailure, 'credentials' | 'payload'> | 'session'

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

export const pushFailure = (
  provider: PushProvider,
  failure: PushFailure,
  status: number,
  error: string,
): PushResult => {
  if (failure === 'credentials' || failure === 'payload') reportPushProviderFault(provider, failure)
  return { ok: false, status, deadToken: failure === 'dead_token', failure, error }
}
