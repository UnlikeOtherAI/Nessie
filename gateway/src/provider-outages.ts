import { captureNodeFault } from '@nessie/error-reporting/node'

export type GatewayProvider = 'apns' | 'fcm'

const FAILURE_WINDOW_MS = 60_000
const FAILED_REQUEST_THRESHOLD = 3

export const createProviderOutageTracker = () => {
  const failures = new Map<GatewayProvider, { since: number; count: number }>()

  return (provider: GatewayProvider, unavailable: boolean): void => {
    if (!unavailable) {
      failures.delete(provider)
      return
    }

    // Count one observation per gateway request, regardless of fan-out.
    const now = Date.now()
    const prior = failures.get(provider)
    const current = prior && now - prior.since < FAILURE_WINDOW_MS
      ? { since: prior.since, count: prior.count + 1 }
      : { since: now, count: 1 }
    failures.set(provider, current)
    if (current.count < FAILED_REQUEST_THRESHOLD) return

    captureNodeFault(new Error(), {
      component: 'gateway',
      surface: 'gateway',
      phase: 'delivery',
      faultCode: 'provider_outage',
      provider,
      fingerprint: ['gateway', provider, 'provider_outage'],
    })
  }
}
