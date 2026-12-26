import { createHash, timingSafeEqual } from 'node:crypto'
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK, type JWTPayload } from 'jose'

import type { AuthProviderConfig } from '@nessie/config'
import { safeFetch, type SafeFetchOptions } from '@nessie/runtime'

import { authorizationCodeExchangeError, AuthExchangeRejectedError } from './auth-exchange-error.js'
import type { SsoTheme } from '../contracts/auth.js'
import { familyNativeSignInRedirectUrl } from '../lib/family-origin.js'
import type { AppConfig } from '../lib/server-context.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import {
  resolveIdentityDisplayName,
  type ExternalAuthIdentity,
} from './identity-display.js'
import {
  exchangeUoaSession,
  type UoaSessionExchange,
} from './uoa-session.js'
import { buildUoaAuthorizeUrl, DESKTOP_REDIRECT_URL } from './uoa-auth.js'

type OidcDiscoveryDocument = {
  authorization_endpoint?: string
  jwks_uri?: string
  token_endpoint?: string
  userinfo_endpoint?: string
}

type TokenResponse = {
  access_token?: string
  id_token?: string
}

type UserInfoResponse = {
  email?: string
  email_verified?: boolean
  name?: string
  picture?: string
  preferred_username?: string
  sub?: string
}

export type ExternalAuthRedirectPolicy = {
  allowedOrigins: Set<string>
  mode: AppConfig['mode']
  teamHostBaseDomain?: string | undefined
}

export type ExternalAuthOptions = SafeFetchOptions & {
  redirectUriPolicy?: ExternalAuthRedirectPolicy
}

export type ExternalAuthExchangeResult = {
  identity: ExternalAuthIdentity
  uoaSession?: UoaSessionExchange
}

const MAX_JWKS_KEYS = 32
const ALLOWED_OIDC_ALGS = new Set(['RS256', 'ES256'] as const)
const ALLOWED_SIGN_IN_PATH = new RegExp(
  '^\\/(?:login|app\\/login|auth\\/callback|callback|'
  + '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\/login)$',
)

const normalizeIssuerUrl = (issuerUrl: string): string => issuerUrl.replace(/\/$/, '')

const buildDiscoveryUrl = (issuerUrl: string): string =>
  `${normalizeIssuerUrl(issuerUrl)}/.well-known/openid-configuration`

const computePkceS256 = (codeVerifier: string): string =>
  createHash('sha256').update(codeVerifier).digest('base64url')

const safeStringEqual = (left: string, right: string): boolean => {
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

const isLoopbackHostname = (host: string): boolean =>
  host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'

export const ensureAllowedExternalRedirectUri = (
  redirectUri: string,
  policy?: ExternalAuthRedirectPolicy,
): void => {
  if (redirectUri === DESKTOP_REDIRECT_URL || redirectUri === familyNativeSignInRedirectUrl()) return
  let parsed: URL
  try {
    parsed = new URL(redirectUri)
  } catch {
    throw new AuthExchangeRejectedError('Redirect URL is not a valid URL')
  }
  const allowLocalHttp = policy?.mode === 'local' && parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)
  if (
    (parsed.protocol !== 'https:' && !allowLocalHttp)
    || parsed.username
    || parsed.password
    || parsed.hash
    || !ALLOWED_SIGN_IN_PATH.test(parsed.pathname)
  ) {
    throw new AuthExchangeRejectedError(`Redirect URL is not allowed: ${redirectUri}`)
  }
  if (
    policy
    && !isOriginAllowed({
      allowedOrigins: policy.allowedOrigins,
      mode: policy.mode,
      origin: parsed.origin,
      teamHostBaseDomain: policy.teamHostBaseDomain,
    })
  ) {
    throw new AuthExchangeRejectedError(`Redirect URL origin is not allowed: ${parsed.origin}`)
  }
}

const ensureOidcProvider = (provider: AuthProviderConfig): void => {
  if (!provider.issuerUrl || !provider.clientId) {
    throw new Error('Provider is missing issuerUrl or clientId')
  }

  if (!['custom', 'oidc', 'uoa'].includes(provider.type)) {
    throw new Error(`Unsupported provider type: ${provider.type}`)
  }
}

// OIDC login egress is pinned end to end: the discovery URL and every endpoint
// the discovery document hands back are validated and dialed through safeFetch
// with no redirect following, so an IdP (or its discovery document) cannot
// bounce the code exchange, JWKS fetch, or userinfo read onto another origin.
const oidcFetchOptions = (options?: ExternalAuthOptions): SafeFetchOptions => {
  const fetchOptions: ExternalAuthOptions = { ...options }
  delete fetchOptions.redirectUriPolicy
  return {
    ...fetchOptions,
    maxRedirects: 0,
  }
}

const ensureIssuerOriginEndpoint = (
  issuerUrl: string,
  endpointName: string,
  endpointUrl: string,
  providerId: string,
): void => {
  const issuerOrigin = new URL(normalizeIssuerUrl(issuerUrl)).origin
  let endpointOrigin: string
  try {
    endpointOrigin = new URL(endpointUrl).origin
  } catch {
    throw new Error(
      `Provider ${providerId} discovery document returned an invalid ${endpointName}`,
    )
  }
  if (endpointOrigin !== issuerOrigin) {
    throw new Error(
      `Provider ${providerId} discovery document ${endpointName} must share the issuer origin `
      + `${issuerOrigin} (got ${endpointOrigin})`,
    )
  }
}

const loadDiscoveryDocument = async (
  provider: AuthProviderConfig,
  options?: SafeFetchOptions,
): Promise<OidcDiscoveryDocument> => {
  ensureOidcProvider(provider)

  const response = await safeFetch(
    buildDiscoveryUrl(provider.issuerUrl!),
    undefined,
    oidcFetchOptions(options),
  )
  if (!response.ok) {
    throw new Error(`Failed to load discovery document for provider ${provider.providerId}`)
  }

  const discovery = (await response.json()) as OidcDiscoveryDocument
  const issuerUrl = provider.issuerUrl!
  for (const [name, endpoint] of [
    ['authorization_endpoint', discovery.authorization_endpoint],
    ['jwks_uri', discovery.jwks_uri],
    ['token_endpoint', discovery.token_endpoint],
    ['userinfo_endpoint', discovery.userinfo_endpoint],
  ] as const) {
    if (endpoint) ensureIssuerOriginEndpoint(issuerUrl, name, endpoint, provider.providerId)
  }
  return discovery
}

const resolveScopes = (provider: AuthProviderConfig): string =>
  provider.scopes.length > 0 ? provider.scopes.join(' ') : 'openid profile email'

const verifyOidcIdToken = async (
  provider: AuthProviderConfig,
  jwksUri: string,
  idToken: string,
  expectedNonce: string,
  options?: SafeFetchOptions,
): Promise<JWTPayload> => {
  let alg: 'RS256' | 'ES256'
  let kid: string | undefined
  try {
    const header = decodeProtectedHeader(idToken)
    if (
      (header.alg !== 'RS256' && header.alg !== 'ES256')
      || !ALLOWED_OIDC_ALGS.has(header.alg)
      || header.b64 !== undefined
      || header.crit !== undefined
      || (header.typ !== undefined && header.typ !== 'JWT')
    ) {
      throw new AuthExchangeRejectedError(`Provider ${provider.providerId} returned an unsupported ID token header`)
    }
    alg = header.alg
    kid = typeof header.kid === 'string' ? header.kid : undefined
  } catch (error) {
    if (error instanceof AuthExchangeRejectedError) throw error
    throw new AuthExchangeRejectedError(`Provider ${provider.providerId} returned a malformed ID token`)
  }

  const jwksResponse = await safeFetch(jwksUri, undefined, oidcFetchOptions(options))
  if (!jwksResponse.ok) {
    throw new Error(`Failed to load JWKS for provider ${provider.providerId}`)
  }
  const jwksBody = (await jwksResponse.json()) as { keys?: unknown }
  if (!Array.isArray(jwksBody.keys) || jwksBody.keys.length === 0 || jwksBody.keys.length > MAX_JWKS_KEYS) {
    throw new Error(`Provider ${provider.providerId} returned an invalid JWKS document`)
  }
  const expectedKty = alg === 'RS256' ? 'RSA' : 'EC'
  const candidates = (jwksBody.keys as JWK[]).filter((key) =>
    key.kty === expectedKty
    && (key.use === undefined || key.use === 'sig')
    && (key.alg === undefined || key.alg === alg)
    && (kid === undefined || key.kid === kid))
  if (candidates.length === 0) {
    throw new AuthExchangeRejectedError(`Provider ${provider.providerId} ID token signing key was not found`)
  }

  const normalizedIssuer = normalizeIssuerUrl(provider.issuerUrl!)
  let lastError: unknown
  for (const jwk of candidates) {
    try {
      const key = await importJWK(jwk, alg)
      const { payload } = await jwtVerify(idToken, key, {
        algorithms: [alg],
        audience: provider.clientId!,
        issuer: [normalizedIssuer, `${normalizedIssuer}/`],
        requiredClaims: ['sub', 'exp', 'nonce'],
      })
      if (typeof payload.nonce !== 'string' || !safeStringEqual(payload.nonce, expectedNonce)) {
        throw new AuthExchangeRejectedError(
          `Provider ${provider.providerId} returned an ID token with a mismatched nonce`,
        )
      }
      if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
        throw new AuthExchangeRejectedError(`Provider ${provider.providerId} returned an ID token without a subject`)
      }
      return payload
    } catch (error) {
      if (error instanceof AuthExchangeRejectedError) throw error
      lastError = error
    }
  }
  throw new AuthExchangeRejectedError(
    `Provider ${provider.providerId} ID token signature or claims verification failed`,
    { cause: lastError },
  )
}

export const buildExternalAuthAuthorizeUrl = async (
  provider: AuthProviderConfig,
  input: {
    ssoIntent?: string
    codeChallenge: string
    prompt?: 'select_account'
    redirectUri: string
    state: string
    teamHint?: string
    organizationId?: string
    theme?: SsoTheme
  },
  options?: ExternalAuthOptions,
): Promise<string> => {
  if (provider.type === 'uoa') {
    return buildUoaAuthorizeUrl(input)
  }

  if (input.ssoIntent) throw new Error('Enterprise sign-in requires UnlikeOtherAI.')
  ensureAllowedExternalRedirectUri(input.redirectUri, options?.redirectUriPolicy)
  const discovery = await loadDiscoveryDocument(provider, options)
  if (!discovery.authorization_endpoint) {
    throw new Error(`Provider ${provider.providerId} does not expose an authorization endpoint`)
  }

  const url = new URL(discovery.authorization_endpoint)
  url.searchParams.set('client_id', provider.clientId!)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  // Bind the returned ID token to this PKCE handshake without extra server state.
  url.searchParams.set('nonce', input.codeChallenge)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', resolveScopes(provider))
  url.searchParams.set('state', input.state)
  if (input.prompt) url.searchParams.set('prompt', input.prompt)
  return url.toString()
}

export const exchangeExternalAuthCode = async (
  provider: AuthProviderConfig,
  input: {
    code: string
    codeVerifier: string
    redirectUri: string
    organizationId?: string
    theme?: SsoTheme
  },
  options?: ExternalAuthOptions,
): Promise<ExternalAuthExchangeResult> => {
  if (provider.type === 'uoa') {
    const uoaSession = await exchangeUoaSession(input, options)
    return { identity: uoaSession.identity, uoaSession }
  }

  ensureAllowedExternalRedirectUri(input.redirectUri, options?.redirectUriPolicy)
  const discovery = await loadDiscoveryDocument(provider, options)
  if (!discovery.token_endpoint || !discovery.userinfo_endpoint || !discovery.jwks_uri) {
    throw new Error(`Provider ${provider.providerId} is missing token, userinfo, or JWKS endpoints`)
  }

  const tokenResponse = await safeFetch(discovery.token_endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: provider.clientId!,
      code: input.code,
      code_verifier: input.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: input.redirectUri,
    }),
  }, oidcFetchOptions(options))

  if (!tokenResponse.ok) {
    throw authorizationCodeExchangeError(
      tokenResponse.status, `Provider ${provider.providerId} rejected the authorization code`,
    )
  }

  const tokenPayload = (await tokenResponse.json()) as TokenResponse
  if (!tokenPayload.access_token) {
    throw new Error(`Provider ${provider.providerId} did not return an access token`)
  }
  if (typeof tokenPayload.id_token !== 'string' || !tokenPayload.id_token.trim()) {
    throw new AuthExchangeRejectedError(`Provider ${provider.providerId} did not return a signed ID token`)
  }

  const expectedNonce = computePkceS256(input.codeVerifier)
  const idClaims = await verifyOidcIdToken(
    provider,
    discovery.jwks_uri,
    tokenPayload.id_token,
    expectedNonce,
    options,
  )

  const userInfoResponse = await safeFetch(discovery.userinfo_endpoint, {
    headers: {
      authorization: `Bearer ${tokenPayload.access_token}`,
    },
  }, oidcFetchOptions(options))

  if (!userInfoResponse.ok) {
    throw authorizationCodeExchangeError(
      userInfoResponse.status, `Provider ${provider.providerId} did not return user information`,
    )
  }

  const userInfo = (await userInfoResponse.json()) as UserInfoResponse
  const idSub = (idClaims.sub as string).trim()
  if (typeof userInfo.sub !== 'string' || userInfo.sub.trim() !== idSub) {
    throw new AuthExchangeRejectedError(`Provider ${provider.providerId} userinfo subject did not match ID token`)
  }

  const idEmail = typeof idClaims.email === 'string' ? idClaims.email.trim().toLowerCase() : undefined
  const infoEmail = typeof userInfo.email === 'string' ? userInfo.email.trim().toLowerCase() : undefined
  if (idEmail && infoEmail && idEmail !== infoEmail) {
    throw new AuthExchangeRejectedError(`Provider ${provider.providerId} userinfo email did not match ID token`)
  }
  const email = idEmail || infoEmail
  if (!email) {
    throw new Error(`Provider ${provider.providerId} did not return an email address`)
  }

  const idVerified = typeof idClaims.email_verified === 'boolean' ? idClaims.email_verified : undefined
  const infoVerified = typeof userInfo.email_verified === 'boolean' ? userInfo.email_verified : undefined
  if (idVerified === false || infoVerified === false) {
    throw new AuthExchangeRejectedError(`Provider ${provider.providerId} returned an unverified email address`)
  }
  const operatorAsserted = provider.emailVerified === 'operator_asserted'
  if (!operatorAsserted && idVerified !== true && infoVerified !== true) {
    throw new AuthExchangeRejectedError(
      `Provider ${provider.providerId} did not confirm email_verified=true `
      + '(set emailVerified="operator_asserted" only for pre-verified directories)',
    )
  }

  return {
    identity: {
      avatarUrl: userInfo.picture ?? (typeof idClaims.picture === 'string' ? idClaims.picture : undefined),
      displayName: resolveIdentityDisplayName(email, [
        typeof idClaims.name === 'string' ? idClaims.name : undefined,
        userInfo.name,
        userInfo.preferred_username,
      ]),
      email,
    },
  }
}
