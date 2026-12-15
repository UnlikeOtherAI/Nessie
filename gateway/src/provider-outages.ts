import { captureNodeFault } from '@nessie/error-reporting/node'

export type GatewayProvider = 'apns' | 'fcm'
export type ProviderHealth = 'healthy' | 'unavailable' | 'irrelevant'
type OutageKind = 'provider_outage' | 'provider_throttled'

const FAILURE_WINDOW_MS = 60_000
const FAILED_REQUEST_THRESHOLD = 3

export const createProviderOutageTracker = () => {
  const failures = new Map<string, { since: number; count: number }>()

  return (provider: GatewayProvider, health: ProviderHealth, kind: OutageKind = 'provider_outage'): void => {
    if (health === 'irrelevant') return
    const key = `${provider}:${kind}`
    if (health === 'healthy') {
      failures.delete(key)
      return
    }

    // Count one observation per gateway request, regardless of fan-out.
    const now = Date.now()
    const prior = failures.get(key)
    const current = prior && now - prior.since < FAILURE_WINDOW_MS
      ? { since: prior.since, count: prior.count + 1 }
      : { since: now, count: 1 }
    failures.set(key, current)
    if (current.count < FAILED_REQUEST_THRESHOLD) return

    captureNodeFault(new Error(), {
      component: 'gateway',
      surface: 'gateway',
      phase: 'delivery',
      faultCode: kind,
      provider,
      fingerprint: ['gateway', provider, kind],
    })
  }
}
