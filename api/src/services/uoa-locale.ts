import { safeFetch } from '@nessie/runtime'
import { clientHash, loadUoaSettings } from './uoa-auth.js'
import type { UoaSessionHttpDeps } from './uoa-team-directory.js'

/** Read the ecosystem-wide locale using the fresh, server-held access token. */
export const readUoaLocale = async (
  accessToken: string,
  options?: UoaSessionHttpDeps,
): Promise<unknown> => {
  const settings = loadUoaSettings()
  const url = new URL(`${settings.baseUrl}/settings/me/global`)
  url.searchParams.set('domain', settings.domain)
  const response = await safeFetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${clientHash(settings)}`,
      'X-UOA-Access-Token': accessToken,
    },
    signal: AbortSignal.timeout(5_000),
  }, { ...options, maxRedirects: 0 })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`[uoa] user locale read returned ${response.status}`)
  const payload = await response.json() as { settings?: { locale?: unknown } }
  return payload.settings?.locale
}

/** Replace the ecosystem-wide locale; the browser never receives this token. */
export const writeUoaLocale = async (
  accessToken: string,
  locale: string,
  options?: UoaSessionHttpDeps,
): Promise<void> => {
  const settings = loadUoaSettings()
  const url = new URL(`${settings.baseUrl}/settings/me/global`)
  url.searchParams.set('domain', settings.domain)
  const response = await safeFetch(url, {
    method: 'PATCH',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${clientHash(settings)}`,
      'Content-Type': 'application/json',
      'X-UOA-Access-Token': accessToken,
    },
    body: JSON.stringify({ settings: { locale } }),
    signal: AbortSignal.timeout(5_000),
  }, { ...options, maxRedirects: 0 })
  if (!response.ok) throw new Error(`[uoa] user locale write returned ${response.status}`)
  const payload = await response.json() as { settings?: { locale?: unknown } }
  if (payload.settings?.locale !== locale) throw new Error('[uoa] user locale write was not confirmed')
}

