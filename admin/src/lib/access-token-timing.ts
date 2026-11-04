import { getAccessTokenExpiresAtMs } from '@nessie/client-core'

/** How long before its `exp` a renewable bearer is renewed rather than used. */
export const ACCESS_TOKEN_RENEWAL_LEEWAY_MS = 120_000

/**
 * What a bearer's own `exp` says about it, read locally and never trusted as
 * admission: `fresh` has more than the renewal leeway left; `due` is still
 * valid but inside the leeway; `expired` is past `exp`, so a request sent with
 * it is known to fail before it is sent; `unknown` is an opaque or malformed
 * bearer whose fate only the server can tell.
 */
export type AccessTokenTiming = 'due' | 'expired' | 'fresh' | 'unknown'

export const accessTokenTiming = (token: string, nowMs = Date.now()): AccessTokenTiming => {
  const expiresAt = getAccessTokenExpiresAtMs(token)
  if (expiresAt === null) return 'unknown'
  if (expiresAt <= nowMs) return 'expired'
  return expiresAt - nowMs <= ACCESS_TOKEN_RENEWAL_LEEWAY_MS ? 'due' : 'fresh'
}
