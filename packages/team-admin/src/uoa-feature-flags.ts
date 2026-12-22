import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { INLINE_CUSTOMER_SUPPORT_FLAG, OTHER_CODING_SESSIONS_FLAG } from '@nessie/schemas'
import { z } from 'zod'

import { resolveUoaBaseUrl } from './uoa-settings.js'

/*
 * Product feature flags from UnlikeOtherAuthenticator. UOA keeps them on the
 * Nessie App (`UOA_APP_IDENTIFIER`, matched to `UOA_CONFIG_URL`'s domain) and
 * answers them at `GET /apps/startup`, which resolves the App's defaults when
 * no person is named. A flag here is a product switch, not an authority. Each
 * keeps its own default when UOA is not configured, does not answer, or does
 * not know the flag: only an explicit `false` turns off one that is on by
 * default, and only an explicit `true` turns on one that is off by default.
 */

const REQUEST_TIMEOUT_MS = 3_000
/** How long an answer is kept when UOA gives no TTL, and the ceiling on the TTL it gives. */
const MAX_CACHE_MS = 5 * 60_000
/** A failed read is retried this soon, so a short UOA outage does not pin the default for long. */
const FAILURE_CACHE_MS = 60_000

const StartupResponseSchema = z.object({
  flags: z.record(z.string(), z.boolean()),
  cacheTtl: z.number().nonnegative().optional(),
}).passthrough()

export type UoaFeatureFlagDeps = {
  baseUrl?: string
  configUrl?: string
  appIdentifier?: string
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  now?: () => number
}

type Cached = { flags: Record<string, boolean> | null; until: number }
let cached: Cached | null = null
let pending: Promise<Record<string, boolean> | null> | null = null

/** For tests: forget the cached answer. */
export const resetUoaFeatureFlagCache = (): void => {
  cached = null
  pending = null
}

const readStartupFlags = async (deps: UoaFeatureFlagDeps, now: number): Promise<Record<string, boolean> | null> => {
  const appIdentifier = deps.appIdentifier ?? process.env.UOA_APP_IDENTIFIER?.trim()
  const configUrl = deps.configUrl ?? process.env.UOA_CONFIG_URL?.trim()
  if (!appIdentifier || !configUrl) {
    cached = { flags: null, until: now + MAX_CACHE_MS }
    return null
  }
  const url = new URL('/apps/startup', `${deps.baseUrl ?? resolveUoaBaseUrl()}/`)
  url.searchParams.set('config_url', configUrl)
  url.searchParams.set('appIdentifier', appIdentifier)
  url.searchParams.set('platform', 'web')
  try {
    const response = await safeFetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.resolveHost ? { resolveHost: deps.resolveHost } : {}),
      maxRedirects: 0,
    })
    if (!response.ok) throw new Error(`UOA startup answered ${response.status}`)
    const parsed = StartupResponseSchema.safeParse(await response.json())
    if (!parsed.success) throw new Error('UOA startup answer is invalid')
    const ttl = Math.min(MAX_CACHE_MS, (parsed.data.cacheTtl ?? MAX_CACHE_MS / 1000) * 1000)
    cached = { flags: parsed.data.flags, until: now + ttl }
    return parsed.data.flags
  } catch {
    cached = { flags: null, until: now + FAILURE_CACHE_MS }
    return null
  }
}

/** The Nessie App's flags as UOA last answered them; null when UOA did not answer. */
export const readUoaFeatureFlags = async (deps: UoaFeatureFlagDeps = {}): Promise<Record<string, boolean> | null> => {
  const now = (deps.now ?? Date.now)()
  if (cached && cached.until > now) return cached.flags
  pending ??= readStartupFlags(deps, now).finally(() => { pending = null })
  return pending
}

/**
 * Whether agents may offer to report a problem to Nessie Support
 * (`inline_customer_support`). Enabled unless UOA explicitly says `false`.
 */
export const isInlineCustomerSupportEnabled = async (deps: UoaFeatureFlagDeps = {}): Promise<boolean> =>
  (await readUoaFeatureFlags(deps))?.[INLINE_CUSTOMER_SUPPORT_FLAG] !== false

/**
 * Whether Dev lists and starts coding sessions other than T3 Code's
 * (`other_coding_sessions`). Off unless UOA explicitly says `true`.
 */
export const isOtherCodingSessionsEnabled = async (deps: UoaFeatureFlagDeps = {}): Promise<boolean> =>
  (await readUoaFeatureFlags(deps))?.[OTHER_CODING_SESSIONS_FLAG] === true
