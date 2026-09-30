import { createHash } from 'node:crypto'
import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'

import { CustomerProviderError } from './customer-provider.js'
import { requestHubSpot } from './hubspot-request.js'

const Exchange = z.object({
  hubId: z.number().int().positive().safe(),
  oauthAccessToken: z.string().min(1).max(4096),
  expiresAtMillis: z.number().int().positive().safe(),
})
export type HubSpotPersonalAccess = { accessToken: string; portalId: string; expiresAt: number }
export type HubSpotPersonalKeyResolver = (key: string) => Promise<HubSpotPersonalAccess>
const RENEWAL_SKEW_MS = 60_000
const MAX_CACHED_KEYS = 100

/** On-demand renewal only; no exchange continues after a connection stops being used. */
export const createHubSpotPersonalKeyResolver = (options: {
  fetchImpl?: typeof safeFetch
  now?: () => number
} = {}): HubSpotPersonalKeyResolver => {
  const fetchImpl = options.fetchImpl ?? safeFetch
  const now = options.now ?? Date.now
  const cache = new Map<string, { promise: Promise<HubSpotPersonalAccess>; value?: HubSpotPersonalAccess }>()
  return async (key) => {
    const digest = createHash('sha256').update(key).digest('hex')
    const existing = cache.get(digest)
    if (existing && (!existing.value || existing.value.expiresAt > now() + RENEWAL_SKEW_MS))
      return existing.promise
    cache.delete(digest)
    if (cache.size >= MAX_CACHED_KEYS) {
      const oldest = [...cache].find(([, entry]) => entry.value)
      if (!oldest) throw new CustomerProviderError('UNAVAILABLE', 'HubSpot authentication is busy.')
      cache.delete(oldest[0])
    }
    const promise = (async () => {
      const raw = await requestHubSpot({
        accessToken: null,
        url: new URL('https://api.hubapi.com/localdevauth/v1/auth/refresh'),
        method: 'POST',
        body: { encodedOAuthRefreshToken: key },
        fetchImpl,
      })
      const result = Exchange.safeParse(raw)
      if (!result.success || result.data.expiresAtMillis <= now())
        throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid credential exchange.')
      return {
        accessToken: result.data.oauthAccessToken,
        portalId: String(result.data.hubId),
        expiresAt: result.data.expiresAtMillis,
      }
    })()
    const entry: { promise: Promise<HubSpotPersonalAccess>; value?: HubSpotPersonalAccess } = { promise }
    cache.set(digest, entry)
    try {
      entry.value = await promise
      return entry.value
    } catch (error) {
      if (cache.get(digest) === entry) cache.delete(digest)
      throw error
    }
  }
}

export const resolveHubSpotPersonalKey = createHubSpotPersonalKeyResolver()
