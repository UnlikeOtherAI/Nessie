import { safeFetch } from '@nessie/runtime'
import { clientHash, loadUoaSettings } from './uoa-auth.js'
import { ensureStoredConfigUrl, parseUoaSessionExchange, type UoaSessionExchange } from './uoa-session.js'

/** Issue an app-scoped, single-use login grant without rotating the source. */
export const issueUoaDebugLogin = async (input: {
  configUrl: string
  refreshToken: string
  previousToken?: string
}): Promise<{ token: string; expiresIn: number }> => {
  const settings = loadUoaSettings()
  const configUrl = ensureStoredConfigUrl(settings, input.configUrl)
  const url = new URL(`${settings.baseUrl}/auth/debug-login/issue`)
  url.searchParams.set('config_url', configUrl)
  const response = await safeFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientHash(settings)}` },
    body: JSON.stringify({ refresh_token: input.refreshToken, previous_token: input.previousToken }),
    signal: AbortSignal.timeout(10_000),
  }, { maxRedirects: 0 })
  if (!response.ok) throw new Error('UnlikeOtherAI could not issue a login code.')
  const body = await response.json() as { token?: unknown; expires_in?: unknown }
  if (typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.token)
    || typeof body.expires_in !== 'number' || !Number.isInteger(body.expires_in)
    || body.expires_in <= 0 || body.expires_in > 1800) {
    throw new Error('UnlikeOtherAI returned an invalid login code.')
  }
  return { token: body.token, expiresIn: body.expires_in }
}

/** Redeem into a fresh UOA refresh family, then validate its identity as usual. */
export const redeemUoaDebugLogin = async (token: string, storedConfigUrl?: string): Promise<UoaSessionExchange> => {
  const settings = loadUoaSettings()
  const configUrl = ensureStoredConfigUrl(settings, storedConfigUrl ?? settings.configUrl)
  const url = new URL(`${settings.baseUrl}/auth/debug-login/redeem`)
  url.searchParams.set('config_url', configUrl)
  const response = await safeFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientHash(settings)}` },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(10_000),
  }, { maxRedirects: 0 })
  if (!response.ok) throw new Error('This login code expired, was renewed, or was already used.')
  const payload = await response.json() as Parameters<typeof parseUoaSessionExchange>[0]
  return parseUoaSessionExchange(payload, settings, configUrl).exchange
}

/** Family logout invalidates its unused grants while preserving redeemed recipients. */
export const revokeUoaRefreshFamily = async (input: { configUrl: string; refreshToken: string }): Promise<void> => {
  const settings = loadUoaSettings()
  const url = new URL(`${settings.baseUrl}/auth/revoke`)
  url.searchParams.set('config_url', ensureStoredConfigUrl(settings, input.configUrl))
  const response = await safeFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientHash(settings)}` },
    body: JSON.stringify({ refresh_token: input.refreshToken, scope: 'family' }),
    signal: AbortSignal.timeout(10_000),
  }, { maxRedirects: 0 })
  if (!response.ok) throw new Error('UnlikeOtherAI logout is temporarily unavailable. Retry sign-out.')
}
