import type { SsoTheme } from '../contracts/auth.js'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { safeFetch } from '@nessie/runtime'
import {
  resolveExternalTeamSelection,
  type ExternalAuthIdentity,
  type ExternalAuthTeam,
} from './identity-display.js'
import { decodeUoaAccessTokenClaims, readUoaTokenString, resolveUoaIdentityFromAccessToken }
  from './uoa-session-identity.js'
export { resolveUoaIdentityFromAccessToken } from './uoa-session-identity.js'
import {
  UOA_SIGN_IN_THEMES,
  clientHash,
  ensureAllowedRedirectUrl,
  loadUoaSettings,
  themedConfigUrl,
  type UoaSettings,
} from './uoa-auth.js'
import {
  fetchUoaTeamDirectory,
  type UoaSessionHttpDeps,
  type UoaTeamDirectory,
} from './uoa-team-directory.js'

export type {
  UoaSessionHttpDeps,
  UoaTeamDirectory,
  UoaTeamDirectoryEntry,
} from './uoa-team-directory.js'

type UoaTokenResponse = {
  access_token?: unknown
  expires_in?: unknown
  refresh_token?: unknown
  refresh_token_expires_in?: unknown
  token_type?: unknown
}

export type UoaSessionExchange = {
  /** Short-lived UOA bearer token; server-side only and never persisted. */
  accessToken: string
  configUrl: string
  identity: ExternalAuthIdentity & {
    externalSubject: string
    uoaTokenVersion: number
    team: ExternalAuthTeam
  }
  refreshToken: string
  refreshTokenExpiresInSeconds: number
  teamDirectory?: UoaTeamDirectory
}

// Local issuer-result provenance never coordinates replicas; durable admission is rechecked by AUTH and UOA.
// eslint-disable-next-line no-restricted-syntax -- Private issuer-result provenance; AUTH owns durable admission.
const exchangeLifetimes = new WeakMap<object, Readonly<{ accessExpiresAt: number; refreshExpiresAt: number }>>()
/** Metadata exists only for a completed authenticated issuer exchange, never a reconstructed DTO. */
export const verifiedUoaExchangeLifetime = (exchange: UoaSessionExchange) => {
  const lifetime = exchangeLifetimes.get(exchange)
  if (!lifetime || lifetime.accessExpiresAt <= Date.now() || lifetime.refreshExpiresAt <= Date.now()) {
    throw new Error('The original verified UnlikeOtherAI exchange is unavailable.')
  }
  return lifetime
}
const retainVerifiedExchange = (original: UoaSessionExchange, complete: UoaSessionExchange): UoaSessionExchange => {
  exchangeLifetimes.set(complete, verifiedUoaExchangeLifetime(original))
  return complete
}

export class UoaSessionRefreshError extends Error {
  constructor(
    message: string,
    public readonly definitive: boolean,
    public readonly upstreamCode?: string,
    public readonly safeTeamSwitchFailure = false,
  ) {
    super(message)
    this.name = 'UoaSessionRefreshError'
  }
}

export type UoaTeamSwitchTarget = {
  organizationId: string
  teamId: string
}

export const UOA_TEAM_SWITCH_GRANT =
  'urn:unlikeotherai:params:oauth:grant-type:team-switch'
const parsePositiveSeconds = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`[uoa] token response carried an invalid ${field}`)
  }
  return value
}

const parseUoaSessionExchange = (
  payload: UoaTokenResponse,
  settings: UoaSettings,
  configUrl: string,
): { accessToken: string; exchange: UoaSessionExchange } => {
  const accessToken = readUoaTokenString(payload.access_token)
  const refreshToken = readUoaTokenString(payload.refresh_token)
  if (!accessToken || !refreshToken || payload.token_type !== 'Bearer') {
    throw new Error('[uoa] token response missing a required token field')
  }
  const accessSeconds = parsePositiveSeconds(payload.expires_in, 'expires_in')
  const refreshTokenExpiresInSeconds = parsePositiveSeconds(
    payload.refresh_token_expires_in,
    'refresh_token_expires_in',
  )
  const claims = decodeUoaAccessTokenClaims(accessToken)
  const identity = resolveUoaIdentityFromAccessToken(accessToken)
  const selectedTeam = resolveExternalTeamSelection(identity.team)
  if (
    claims.domain !== settings.domain
    || claims.client_id !== clientHash(settings)
    || !identity.externalSubject
    || !identity.team
    || identity.uoaTokenVersion === undefined
    || !selectedTeam.organizationId
    || !selectedTeam.teamId
  ) {
    throw new Error('[uoa] token response carried an incomplete session proof')
  }
  const exchange: UoaSessionExchange = {
    accessToken,
    configUrl,
    identity: {
      ...identity,
      externalSubject: identity.externalSubject,
      uoaTokenVersion: identity.uoaTokenVersion,
      team: identity.team,
    },
    refreshToken,
    refreshTokenExpiresInSeconds,
    teamDirectory: { entries: [], pendingInvites: [] },
  }
  const now = Date.now()
  const accessExpiresAt = Math.min(now + accessSeconds * 1000,
    typeof claims.exp === 'number' && Number.isSafeInteger(claims.exp) ? claims.exp * 1000 : Infinity)
  if (accessExpiresAt <= now) throw new Error('[uoa] issuer access token expired')
  exchangeLifetimes.set(exchange, Object.freeze({ accessExpiresAt,
    refreshExpiresAt: now + refreshTokenExpiresInSeconds * 1000 }))
  return { accessToken, exchange }
}

// Both UOA login calls carry credentials and must never follow a redirect: the
// token exchange POSTs the authorization code + PKCE verifier, and the team
// directory carries the bearer access token. safeFetch validates the URL and
// pins the socket to the vetted addresses; maxRedirects 0 returns any 3xx raw.
// The options are injectable so tests can stub DNS resolution at this seam.
const uoaFetchOptions = (options?: UoaSessionHttpDeps) => ({
  ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  ...(options?.resolveHost ? { resolveHost: options.resolveHost } : {}),
  maxRedirects: 0,
})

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
  }, uoaFetchOptions(options))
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
  }, uoaFetchOptions(options))
  if (!response.ok) throw new Error(`[uoa] user locale write returned ${response.status}`)
  const payload = await response.json() as { settings?: { locale?: unknown } }
  if (payload.settings?.locale !== locale) throw new Error('[uoa] user locale write was not confirmed')
}

const ensureStoredConfigUrl = (
  settings: UoaSettings,
  storedConfigUrl: string,
): string => {
  try {
    const expected = new URL(settings.configUrl)
    const actual = new URL(storedConfigUrl)
    const theme = actual.searchParams.get('theme')
    actual.searchParams.delete('theme')
    if (
      actual.toString() !== expected.toString()
      || (theme !== null && !(theme in UOA_SIGN_IN_THEMES))
    ) {
      throw new Error('invalid')
    }
    return storedConfigUrl
  } catch {
    throw new UoaSessionRefreshError(
      '[uoa] stored refresh session has an invalid config URL',
      true,
    )
  }
}

/**
 * Exchange the authorization code for tokens and resolve the user identity from
 * the access-token claims.
 */
export const exchangeUoaSession = async (
  input: {
    code: string
    codeVerifier: string
    redirectUri: string
    theme?: SsoTheme
  } & UoaSessionHttpDeps,
  options?: UoaSessionHttpDeps,
): Promise<UoaSessionExchange> => {
  const settings = loadUoaSettings()
  ensureAllowedRedirectUrl(settings, input.redirectUri)

  if (!settings.clientSecret) {
    throw new Error('[uoa] UOA_CLIENT_SECRET is not set — approve the integration and configure the secret')
  }

  const tokenUrl = new URL(`${settings.baseUrl}/auth/token`)
  const configUrl = themedConfigUrl(settings, input.theme)
  tokenUrl.searchParams.set('config_url', configUrl)

  const response = await safeFetch(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${clientHash(settings)}`,
    },
    body: JSON.stringify({
      code: input.code,
      redirect_url: input.redirectUri,
      code_verifier: input.codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  }, uoaFetchOptions(options ?? input))
  if (!response.ok) {
    throw new Error(`[uoa] token endpoint returned ${response.status}`)
  }

  const parsed = parseUoaSessionExchange((await response.json()) as UoaTokenResponse, settings, configUrl)
  return retainVerifiedExchange(parsed.exchange, {
    ...parsed.exchange,
    teamDirectory: await fetchUoaTeamDirectory(
      settings,
      configUrl,
      parsed.accessToken,
      options ?? input,
    ),
  })
}

export const exchangeUoaCode = async (
  input: {
    code: string
    codeVerifier: string
    redirectUri: string
    theme?: SsoTheme
  } & UoaSessionHttpDeps,
  options?: UoaSessionHttpDeps,
): Promise<ExternalAuthIdentity> =>
  (await exchangeUoaSession(input, options)).identity

const upstreamErrorCode = async (response: Response): Promise<string | undefined> => {
  try {
    const payload = await response.json() as { code?: unknown; error?: unknown }
    return readUoaTokenString(payload.code) ?? readUoaTokenString(payload.error)
  } catch {
    return undefined
  }
}

const isSafeTeamSwitchFailure = (
  status: number,
  code: string | undefined,
): boolean =>
  (status === 403
    && (code === 'INTERACTION_REQUIRED' || code === 'TEAM_NOT_AVAILABLE'))
  || (status === 409 && code === 'TEAM_SWITCH_CONFLICT')

export const refreshUoaSession = async (input: {
  configUrl: string
  expectedIdentity: UoaSessionIdentity
  refreshToken: string
  teamSwitch?: UoaTeamSwitchTarget
} & UoaSessionHttpDeps): Promise<UoaSessionExchange> => {
  const settings = loadUoaSettings()
  const configUrl = ensureStoredConfigUrl(settings, input.configUrl)
  const tokenUrl = new URL(`${settings.baseUrl}/auth/token`)
  tokenUrl.searchParams.set('config_url', configUrl)
  let response: Response
  try {
    response = await safeFetch(tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${clientHash(settings)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input.teamSwitch
        ? {
            grant_type: UOA_TEAM_SWITCH_GRANT,
            refresh_token: input.refreshToken,
            organization_id: input.teamSwitch.organizationId,
            team_id: input.teamSwitch.teamId,
          }
        : {
            grant_type: 'refresh_token',
            refresh_token: input.refreshToken,
          }),
      signal: AbortSignal.timeout(10_000),
    }, {
      fetchImpl: input.fetchImpl,
      maxRedirects: 0,
      resolveHost: input.resolveHost,
    })
  } catch {
    throw new UoaSessionRefreshError(
      '[uoa] refresh endpoint is temporarily unavailable',
      false,
    )
  }
  if (!response.ok) {
    const code = await upstreamErrorCode(response)
    const safeSwitchFailure = Boolean(
      input.teamSwitch && isSafeTeamSwitchFailure(response.status, code),
    )
    throw new UoaSessionRefreshError(
      `[uoa] refresh endpoint returned ${response.status}`,
      code === 'INVALID_REFRESH_TOKEN'
        || (!input.teamSwitch && [400, 401, 403].includes(response.status)),
      code,
      safeSwitchFailure,
    )
  }

  let parsedRefresh: ReturnType<typeof parseUoaSessionExchange>
  try {
    parsedRefresh = parseUoaSessionExchange(
      await response.json() as UoaTokenResponse,
      settings,
      configUrl,
    )
  } catch (error) {
    throw new UoaSessionRefreshError(
      error instanceof Error ? error.message : '[uoa] invalid refresh response',
      false,
    )
  }
  const refreshed = parsedRefresh.exchange
  const selected = resolveExternalTeamSelection(refreshed.identity.team)
  // An ordinary refresh retains its original exact Team. Only the explicit
  // issuer Team-switch grant can select its separately verified target.
  const expectedTeam = input.teamSwitch ?? input.expectedIdentity
  if (
    input.expectedIdentity.tokenVersion === null
    || refreshed.identity.externalSubject !== input.expectedIdentity.subject
    || refreshed.identity.uoaTokenVersion < input.expectedIdentity.tokenVersion
    || selected.organizationId !== expectedTeam.organizationId
    || selected.teamId !== expectedTeam.teamId
  ) {
    throw new UoaSessionRefreshError(
      '[uoa] refresh response changed the bound session identity',
      true,
    )
  }
  return retainVerifiedExchange(refreshed, {
    ...refreshed,
    teamDirectory: await fetchUoaTeamDirectory(
      settings,
      configUrl,
      parsedRefresh.accessToken,
      input,
    ),
  })
}
