import { matchesUoaClient } from './uoa-client-binding.js'
import { randomUUID } from 'node:crypto'
import type { UoaAssuranceInput } from './uoa-assurance.js'
import { sameOriginalAssurance } from './uoa-refresh-original.js'
import { authorizationCodeExchangeError } from './auth-exchange-error.js'
import type { SsoTheme } from '../contracts/auth.js'
import { TeamInterfaceSchema, type TeamInterface, type UoaSessionIdentity } from '@nessie/schemas'
import { safeFetch } from '@nessie/runtime'
import {
  resolveExternalTeamSelection,
  resolveIdentityDisplayName,
  type ExternalAuthIdentity,
  type ExternalAuthTeam,
} from './identity-display.js'
import {
  UOA_SIGN_IN_THEMES,
  clientHash,
  nativeTeamEntryInterface,
  signInInterfaceOf,
  TEAM_ENTRY_INTERFACE_PARAM,
  ensureExchangeRedirectUrl,
  loadUoaSettings,
  themedConfigUrl,
  type UoaSettings,
} from './uoa-auth.js'
import { SIGN_IN_INTERFACE_PARAM } from './uoa-sign-in-theme.js'
import {
  fetchUoaTeamDirectory,
  type UoaSessionHttpDeps,
  type UoaTeamDirectory,
} from './uoa-team-directory.js'
export { readUoaLocale, writeUoaLocale } from './uoa-locale.js'
import { requestUoaRefreshTokens } from './uoa-session-refresh-request.js'

export type {
  UoaSessionHttpDeps,
  UoaTeamDirectory,
  UoaTeamDirectoryEntry,
} from './uoa-team-directory.js'

type UoaTokenResponse = {
  team_interface?: unknown
  assurance_ref?: unknown
  assurance_expires_at?: unknown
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
  teamEntryInterface?: TeamInterface
  identity: ExternalAuthIdentity & {
    externalSubject: string
    uoaTokenVersion: number
    team: ExternalAuthTeam
  }
  assurance?: { id: string; assuranceId: string; reference: string; expiresAt: Date;
  clientDomain: string; connectionId?: string }
  refreshToken: string
  refreshTokenExpiresInSeconds: number
  teamDirectory?: UoaTeamDirectory
}

export class UoaSessionRefreshError extends Error {
  constructor(
    message: string,
    public readonly definitive: boolean,
    public readonly upstreamCode?: string,
    public readonly safeTeamSwitchFailure = false,
    options?: ErrorOptions,
    public readonly upstreamStatus?: number,
  ) {
    super(message, options)
    this.name = 'UoaSessionRefreshError'
  }
}

export type UoaTeamSwitchTarget = {
  organizationId: string
  teamId: string
}

export const UOA_TEAM_SWITCH_GRANT =
  'urn:unlikeotherai:params:oauth:grant-type:team-switch'
const trimString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const stringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .map(trimString)
    .filter((item): item is string => Boolean(item))
}

const stringRecord = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  const entries = Object.entries(value)
    .map(([key, item]) => [trimString(key), trimString(item)] as const)
    .filter((entry): entry is readonly [string, string] => Boolean(entry[0]) && Boolean(entry[1]))
  return Object.fromEntries(entries)
}

const decodeJwtClaims = (token: string): Record<string, unknown> => {
  const segment = token.split('.')[1]
  if (!segment) {
    throw new Error('[uoa] access token is not a JWT')
  }
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<string, unknown>
}

const parseUoaTeam = (claims: Record<string, unknown>): ExternalAuthTeam | undefined => {
  const orgClaim = claims.org
  const activeClaim = claims.active
  const org = orgClaim && typeof orgClaim === 'object' && !Array.isArray(orgClaim)
    ? orgClaim as Record<string, unknown>
    : undefined
  const active = activeClaim && typeof activeClaim === 'object' && !Array.isArray(activeClaim)
    ? activeClaim as Record<string, unknown>
    : undefined

  const team: ExternalAuthTeam = {
    teamIds: stringArray(org?.teams),
    teamRoles: stringRecord(org?.team_roles),
  }
  const activeOrgId = trimString(active?.orgId)
  const activeTeamId = trimString(active?.teamId)
  const orgId = trimString(org?.org_id)
  const orgRole = trimString(org?.org_role)

  if (activeOrgId) team.activeOrgId = activeOrgId
  if (activeTeamId) team.activeTeamId = activeTeamId
  if (orgId) team.orgId = orgId
  if (orgRole) team.orgRole = orgRole

  if (
    !team.activeOrgId &&
    !team.activeTeamId &&
    !team.orgId &&
    !team.orgRole &&
    team.teamIds.length === 0 &&
    Object.keys(team.teamRoles).length === 0
  ) {
    return undefined
  }
  return team
}

export const resolveUoaIdentityFromAccessToken = (accessToken: string): ExternalAuthIdentity => {
  const claims = decodeJwtClaims(accessToken)
  const email = trimString(claims.email)?.toLowerCase() ?? ''
  if (!email) {
    throw new Error('[uoa] access token did not carry an email claim')
  }
  const name = trimString(claims.name)
  const preferredUsername = trimString(claims.preferred_username)

  const identity: ExternalAuthIdentity = {
    displayName: resolveIdentityDisplayName(email, [name, preferredUsername]),
    email,
  }
  const tokenVersion = claims.tv
  if (tokenVersion !== undefined) {
    if (typeof tokenVersion !== 'number' || !Number.isSafeInteger(tokenVersion) || tokenVersion < 0) {
      throw new Error('[uoa] access token carried an invalid tv claim')
    }
    identity.uoaTokenVersion = tokenVersion
  }
  const externalSubject = trimString(claims.sub)
  const team = parseUoaTeam(claims)
  if (externalSubject) identity.externalSubject = externalSubject
  if (team) identity.team = team
  return identity
}

const parsePositiveSeconds = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`[uoa] token response carried an invalid ${field}`)
  }
  return value
}

export const parseUoaSessionExchange = (
  payload: UoaTokenResponse,
  settings: UoaSettings,
  configUrl: string,
): { accessToken: string; exchange: UoaSessionExchange } => {
  const accessToken = trimString(payload.access_token)
  const refreshToken = trimString(payload.refresh_token)
  if (!accessToken || !refreshToken || payload.token_type !== 'Bearer') {
    throw new Error('[uoa] token response missing a required token field')
  }
  parsePositiveSeconds(payload.expires_in, 'expires_in')
  const refreshTokenExpiresInSeconds = parsePositiveSeconds(
    payload.refresh_token_expires_in,
    'refresh_token_expires_in',
  )
  const claims = decodeJwtClaims(accessToken)
  const identity = resolveUoaIdentityFromAccessToken(accessToken)
  const selectedTeam = resolveExternalTeamSelection(identity.team)
  if (
    claims.domain !== settings.domain
    || !matchesUoaClient(claims, clientHash(settings))
    || !identity.externalSubject
    || !identity.team
    || identity.uoaTokenVersion === undefined
    || !selectedTeam.organizationId
    || !selectedTeam.teamId
  ) {
    throw new Error('[uoa] token response carried an incomplete session proof')
  }
  const entryInterface = TeamInterfaceSchema.safeParse(new URL(configUrl).searchParams.get(TEAM_ENTRY_INTERFACE_PARAM))
  if (entryInterface.success && payload.team_interface !== entryInterface.data) {
    throw new Error('[uoa] token response did not confirm the requested app team scope')
  }
  const assuranceRef = trimString(payload.assurance_ref)
  const assuranceId = trimString(claims.assurance_id)
  const expiresAt = typeof payload.assurance_expires_at === 'string'
    ? new Date(payload.assurance_expires_at) : undefined
  const carriesAssurance = assuranceRef || assuranceId || payload.assurance_expires_at !== undefined
    || claims.assurance_version !== undefined
  if (carriesAssurance && (claims.assurance_version !== 1 || !assuranceRef || !assuranceId || !expiresAt
    || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())) {
    throw new Error('[uoa] token response carried incomplete assurance proof')
  }
  const assurance = assuranceRef && assuranceId && expiresAt
    ? { id: randomUUID(), assuranceId, reference: assuranceRef, expiresAt, clientDomain: settings.domain,
      ...(trimString(claims.assurance_connection_id)
        ? { connectionId: trimString(claims.assurance_connection_id) } : {}) } : undefined
  return { accessToken, exchange: {
    accessToken,
    configUrl,
    ...(entryInterface.success ? { teamEntryInterface: entryInterface.data } : {}),
    ...(assurance ? { assurance } : {}),
    identity: {
      ...identity,
      ...(assurance ? { assuranceCredentialId: assurance.id } : {}),
      externalSubject: identity.externalSubject,
      uoaTokenVersion: identity.uoaTokenVersion,
      team: identity.team,
    },
    refreshToken,
    refreshTokenExpiresInSeconds,
    teamDirectory: { entries: [], pendingInvites: [] },
  } }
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

export const ensureStoredConfigUrl = (
  settings: UoaSettings,
  storedConfigUrl: string,
): string => {
  try {
    const expected = new URL(settings.configUrl)
    const actual = new URL(storedConfigUrl)
    const organizationIds = actual.searchParams.getAll('organizationId')
    const organizationId = organizationIds[0]
    actual.searchParams.delete('organizationId')
    const theme = actual.searchParams.get('theme')
    actual.searchParams.delete('theme')
    // A family sign-in's config names the family's look and nothing else.
    const signInInterfaces = actual.searchParams.getAll(SIGN_IN_INTERFACE_PARAM)
    actual.searchParams.delete(SIGN_IN_INTERFACE_PARAM)
    const entryInterfaces = actual.searchParams.getAll(TEAM_ENTRY_INTERFACE_PARAM)
    actual.searchParams.delete(TEAM_ENTRY_INTERFACE_PARAM)
    if (
      actual.toString() !== expected.toString()
      || entryInterfaces.length > 1 || entryInterfaces.some((value) => !TeamInterfaceSchema.safeParse(value).success)
      || signInInterfaces.length > 1 || signInInterfaces.some((value) => value !== 'family')
      || organizationIds.length > 1
      || (organizationId !== undefined && !/^[A-Za-z0-9_-]{1,256}$/.test(organizationId))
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
    organizationId?: string
    theme?: SsoTheme
  } & UoaSessionHttpDeps,
  options?: UoaSessionHttpDeps,
): Promise<UoaSessionExchange> => {
  const settings = loadUoaSettings()
  ensureExchangeRedirectUrl(settings, input.redirectUri)

  if (!settings.clientSecret) {
    throw new Error('[uoa] UOA_CLIENT_SECRET is not set — approve the integration and configure the secret')
  }

  const tokenUrl = new URL(`${settings.baseUrl}/auth/token`)
  const configUrl = themedConfigUrl(settings, input.theme, input.organizationId, signInInterfaceOf(input.redirectUri),
    nativeTeamEntryInterface(input.redirectUri))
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
    throw authorizationCodeExchangeError(response.status, `[uoa] token endpoint returned ${response.status}`)
  }

  const parsed = parseUoaSessionExchange((await response.json()) as UoaTokenResponse, settings, configUrl)
  return {
    ...parsed.exchange,
    teamDirectory: await fetchUoaTeamDirectory(
      settings,
      configUrl,
      parsed.accessToken,
      options ?? input,
    ),
  }
}

export const exchangeUoaCode = async (
  input: {
    code: string
    codeVerifier: string
    redirectUri: string
    organizationId?: string
    theme?: SsoTheme
  } & UoaSessionHttpDeps,
  options?: UoaSessionHttpDeps,
): Promise<ExternalAuthIdentity> =>
  (await exchangeUoaSession(input, options)).identity

const upstreamErrorCode = async (response: Response): Promise<string | undefined> => {
  try {
    const payload = await response.json() as { code?: unknown; error?: unknown }
    return trimString(payload.code) ?? trimString(payload.error)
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
  expectedAssurance?: UoaAssuranceInput
  refreshToken: string
  teamSwitch?: UoaTeamSwitchTarget
} & UoaSessionHttpDeps): Promise<UoaSessionExchange> => {
  const settings = loadUoaSettings()
  const configUrl = ensureStoredConfigUrl(settings, input.configUrl)
  if (input.expectedAssurance?.id !== input.expectedIdentity.assuranceCredentialId
    || (input.expectedAssurance && (input.expectedAssurance.clientDomain !== settings.domain
      || input.expectedAssurance.expiresAt.getTime() <= Date.now()))) {
    throw new UoaSessionRefreshError('[uoa] original refresh custody is unavailable', true)
  }
  const tokenUrl = new URL(`${settings.baseUrl}/auth/token`)
  tokenUrl.searchParams.set('config_url', configUrl)
  let response: Response
  let payload: unknown
  try {
    const result = await requestUoaRefreshTokens(tokenUrl, {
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
    }, input)
    response = result.response
    payload = result.payload
  } catch (error) {
    throw new UoaSessionRefreshError(
      '[uoa] refresh endpoint is temporarily unavailable',
      false,
      undefined, false, { cause: error },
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
        || (!input.teamSwitch && [401, 403].includes(response.status)),
      code,
      safeSwitchFailure, undefined, response.status,
    )
  }

  let parsedRefresh: ReturnType<typeof parseUoaSessionExchange>
  try {
    parsedRefresh = parseUoaSessionExchange(
      payload as UoaTokenResponse,
      settings,
      configUrl,
    )
  } catch (error) {
    throw new UoaSessionRefreshError(
      error instanceof Error ? error.message : '[uoa] invalid refresh response',
      false,
      undefined, false, { cause: error },
    )
  }
  const refreshed = parsedRefresh.exchange
  const selected = resolveExternalTeamSelection(refreshed.identity.team)
  // An ordinary refresh retains its exact original epoch and selected scope.
  // An explicit legacy switch still names its target; proof-bearing switches
  // require fresh authorization upstream and cannot replace original custody.
  const expectedTeam = input.teamSwitch ?? input.expectedIdentity
  if (
    input.expectedIdentity.tokenVersion === null
    || refreshed.identity.externalSubject !== input.expectedIdentity.subject
    || refreshed.identity.uoaTokenVersion !== input.expectedIdentity.tokenVersion
    || (
      expectedTeam
      && (
        selected.organizationId !== expectedTeam.organizationId
        || selected.teamId !== expectedTeam.teamId
      )
    )
  ) {
    throw new UoaSessionRefreshError(
      '[uoa] refresh response changed the bound session identity',
      true,
    )
  }
  const original = input.expectedAssurance
  if (original?.id !== input.expectedIdentity.assuranceCredentialId
    || !sameOriginalAssurance(original, refreshed.assurance)
    || (original && (selected.organizationId !== input.expectedIdentity.organizationId
      || selected.teamId !== input.expectedIdentity.teamId))) {
    throw new UoaSessionRefreshError('[uoa] refresh response replaced its original session proof', true)
  }
  // No directory or service request may use a substituted proof. Normalize only
  // the decoder's ephemeral local ID after the complete original matches.
  if (original && refreshed.assurance) {
    refreshed.assurance = { ...refreshed.assurance, id: original.id }
    refreshed.identity = { ...refreshed.identity, assuranceCredentialId: original.id }
  }
  return {
    ...refreshed,
    teamDirectory: await fetchUoaTeamDirectory(
      settings,
      configUrl,
      parsedRefresh.accessToken,
      input,
    ),
  }
}
