import { beforeEach as beforeTransportTest } from 'node:test'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'

beforeTransportTest(mockPinnedFetch)

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test, { afterEach } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'

import type { AuthProviderConfig } from '@nessie/config'
import type { SafeFetchOptions } from '@nessie/runtime'

import {
  buildExternalAuthAuthorizeUrl,
  exchangeExternalAuthCode,
  type ExternalAuthOptions,
} from '../src/services/external-auth.js'

// OIDC login egress goes through safeFetch (validated + IP-pinned, no redirect
// following); stub DNS at that seam so tests stay hermetic while the pinned
// transport itself still runs.
const safeFetchTestOptions: SafeFetchOptions = {
  resolveHost: async () => ['93.184.216.34'],
}

const provider: AuthProviderConfig = {
  providerId: 'acme-oidc',
  type: 'oidc',
  label: 'Acme SSO',
  enabled: true,
  autoRedirect: false,
  clientId: 'client-123',
  issuerUrl: 'https://idp.example.com',
  scopes: [],
  mappingRules: {},
  emailVerified: 'required',
}

const DISCOVERY = {
  authorization_endpoint: 'https://idp.example.com/authorize',
  jwks_uri: 'https://idp.example.com/.well-known/jwks.json',
  token_endpoint: 'https://idp.example.com/token',
  userinfo_endpoint: 'https://idp.example.com/userinfo',
}

const VERIFIER = 'verifier-1'
const NONCE = createHash('sha256').update(VERIFIER).digest('base64url')

const keyPairPromise = (async () => {
  const pair = await generateKeyPair('RS256')
  const jwk = await exportJWK(pair.publicKey)
  return {
    privateKey: pair.privateKey,
    jwks: { keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] },
  }
})()

const signIdToken = async (claims: Record<string, unknown> = {}): Promise<string> => {
  const { privateKey } = await keyPairPromise
  return new SignJWT({ sub: 'sub-1', nonce: NONCE, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1', typ: 'JWT' })
    .setIssuer('https://idp.example.com')
    .setAudience('client-123')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)
}

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

/** Serve discovery, JWKS, token and userinfo from one stub keyed on the URL. */
const stubIdp = async (
  userInfo: Record<string, unknown>,
  options: { idToken?: string | null; idClaims?: Record<string, unknown> } = {},
): Promise<void> => {
  const { jwks } = await keyPairPromise
  const idToken = options.idToken === undefined
    ? await signIdToken(options.idClaims)
    : options.idToken
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.includes('/.well-known/openid-configuration')) return json(DISCOVERY)
    if (url.includes('/.well-known/jwks.json')) return json(jwks)
    if (url.endsWith('/token')) {
      return json({ access_token: 'at-1', ...(idToken !== null ? { id_token: idToken } : {}) })
    }
    if (url.endsWith('/userinfo')) return json({ sub: 'sub-1', ...userInfo })
    throw new Error(`unexpected fetch: ${url}`)
  }) as typeof globalThis.fetch
}

const exchange = (
  overrideProvider: AuthProviderConfig = provider,
  extraOptions?: Partial<ExternalAuthOptions>,
  redirectUri = 'https://app.example.com/callback',
) =>
  exchangeExternalAuthCode(overrideProvider, {
    code: 'code-1',
    codeVerifier: VERIFIER,
    redirectUri,
  }, { ...safeFetchTestOptions, ...extraOptions })

test('authorize URL binds nonce to the PKCE codeChallenge and validates redirectUri', async () => {
  await stubIdp({ email: 'user@example.com', email_verified: true })
  const policy = { allowedOrigins: new Set(['https://app.example.com']), mode: 'selfHosted' as const }
  const authUrl = new URL(await buildExternalAuthAuthorizeUrl(provider, {
    codeChallenge: NONCE,
    redirectUri: 'https://app.example.com/login',
    state: 'state-1',
  }, { ...safeFetchTestOptions, redirectUriPolicy: policy }))
  assert.equal(authUrl.searchParams.get('nonce'), NONCE)

  await assert.rejects(
    buildExternalAuthAuthorizeUrl(provider, {
      codeChallenge: NONCE,
      redirectUri: 'https://evil.example.com/login',
      state: 'state-1',
    }, { ...safeFetchTestOptions, redirectUriPolicy: policy }),
    /Redirect URL origin is not allowed/,
  )
})

test('an IdP-asserted unverified email is refused', async () => {
  await stubIdp({ email: 'victim@example.com', email_verified: false, name: 'Mallory' })
  await assert.rejects(exchange(), /unverified email/i)
})

test('a verified email with signed ID token and matching nonce and sub is accepted', async () => {
  await stubIdp({ email: 'user@example.com', email_verified: true, name: 'Real User' })
  const result = await exchange()
  assert.equal(result.identity.email, 'user@example.com')
})

test('omitted email_verified fails closed by default and succeeds only with operator_asserted', async () => {
  await stubIdp({ email: 'user@example.com', name: 'Real User' })
  await assert.rejects(exchange(), /did not confirm email_verified=true/i)

  const assertedProvider: AuthProviderConfig = { ...provider, emailVerified: 'operator_asserted' }
  const result = await exchange(assertedProvider)
  assert.equal(result.identity.email, 'user@example.com')

  // Even under operator_asserted, an explicit email_verified: false is still refused.
  await stubIdp({ email: 'victim@example.com', email_verified: false, name: 'Mallory' })
  await assert.rejects(exchange(assertedProvider), /unverified email/i)
})

test('missing ID token, bad nonce, or userinfo sub mismatch are rejected', async () => {
  await stubIdp({ email: 'user@example.com', email_verified: true }, { idToken: null })
  await assert.rejects(exchange(), /did not return a signed ID token/i)

  await stubIdp({ email: 'user@example.com', email_verified: true }, { idClaims: { nonce: 'wrong-nonce' } })
  await assert.rejects(exchange(), /mismatched nonce/i)

  await stubIdp({ sub: 'sub-different', email: 'user@example.com', email_verified: true })
  await assert.rejects(exchange(), /userinfo subject did not match ID token/i)
})

test('a discovery document naming a cross-origin token_endpoint is rejected', async () => {
  globalThis.fetch = (async () => json({
    ...DISCOVERY,
    token_endpoint: 'https://evil.example.com/token',
  })) as typeof globalThis.fetch
  await assert.rejects(exchange(), /token_endpoint must share the issuer origin/)
})

test('a discovery document naming a cross-origin userinfo_endpoint is rejected', async () => {
  globalThis.fetch = (async () => json({
    ...DISCOVERY,
    userinfo_endpoint: 'https://evil.example.com/userinfo',
  })) as typeof globalThis.fetch
  await assert.rejects(exchange(), /userinfo_endpoint must share the issuer origin/)
})

test('a discovery document naming a cross-origin authorization_endpoint is rejected', async () => {
  globalThis.fetch = (async () => json({
    ...DISCOVERY,
    authorization_endpoint: 'https://evil.example.com/authorize',
  })) as typeof globalThis.fetch
  await assert.rejects(exchange(), /authorization_endpoint must share the issuer origin/)
})

test('a discovery document naming a cross-origin jwks_uri is rejected', async () => {
  globalThis.fetch = (async () => json({
    ...DISCOVERY,
    jwks_uri: 'https://evil.example.com/jwks.json',
  })) as typeof globalThis.fetch
  await assert.rejects(exchange(), /jwks_uri must share the issuer origin/)
})
