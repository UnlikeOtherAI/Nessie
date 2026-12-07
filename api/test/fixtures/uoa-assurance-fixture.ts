import assert from 'node:assert/strict'
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, type PinnedFetch, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { persistUoaAssurance } from '../../src/services/uoa-assurance.js'

export const installFixtureUoaEnvironment = (settings: UoaDelegatedIdentitySettings) => {
  const environment = { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(settings.privateKeyPem).toString('base64'),
    UOA_JWKS_URL: `https://${settings.sourceDomain}/jwks`, UOA_REDIRECT_URL: `https://${settings.sourceDomain}/callback` }
  const previous = new Map(Object.keys(environment).map(key => [key, process.env[key]]))
  Object.assign(process.env, environment)
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** Real encrypted original custody and signed HTTP boundary for canonical display/role fixtures. */
export const createUoaAssuranceFixture = async (
  original: Omit<UoaSessionIdentity, 'assuranceCredentialId'>, settings: UoaDelegatedIdentitySettings,
) => {
  const prisma = new PrismaClient()
  const identity = { ...original, assuranceCredentialId: randomUUID() }
  const encryption = `isolated-fixture-${randomUUID()}`
  const reference = `original-fixture-${randomUUID()}`
  await persistUoaAssurance(prisma, identity, { id: identity.assuranceCredentialId,
    assuranceId: randomUUID(), reference, clientDomain: settings.sourceDomain,
    expiresAt: new Date(Date.now() + 600_000) }, encryption)
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  const publicKey = createPublicKey(settings.privateKeyPem)
  const restoreEnvironment = installFixtureUoaEnvironment(settings)
  return {
    identity, resolver,
    depsFor: (body: unknown | ((url: URL, init?: RequestInit) => unknown), status = 200) => ({
      settings, assuranceResolver: resolver,
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async (url, init) => {
        const requestUrl = new URL(String(url))
        assert.equal(requestUrl.origin, settings.authBaseUrl)
        assert.ok(requestUrl.pathname.startsWith('/org/'))
        assert.equal(requestUrl.searchParams.get('domain'), settings.sourceDomain)
        assert.equal(requestUrl.searchParams.get('config_url'), settings.configUrl)
        const headers = new Headers(init?.headers)
        assert.equal(headers.get('authorization'), `Bearer ${createHash('sha256')
          .update(settings.sourceDomain + settings.clientSecret).digest('hex')}`)
        const jwt = headers.get('x-uoa-subject-assertion')!
        const parts = jwt.split('.')
        assert.equal(parts.length, 3)
        const [header, payload, signature] = parts
        assert.deepEqual(JSON.parse(Buffer.from(header!, 'base64url').toString()),
          { alg: 'RS256', kid: settings.kid, typ: 'JWT' })
        assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey,
          Buffer.from(signature!, 'base64url')), true)
        const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
        const now = Math.floor(Date.now() / 1000)
        assert.equal(claims.iss, settings.sourceDomain)
        assert.equal(claims.source_domain, settings.sourceDomain)
        assert.equal(claims.aud, `${settings.authBaseUrl}/org`)
        assert.ok(Number.isSafeInteger(claims.iat) && Math.abs(now - claims.iat) <= 5)
        assert.equal(claims.exp, claims.iat + 60)
        assert.ok(claims.exp > now && typeof claims.jti === 'string' && claims.jti.length > 0)
        assert.equal(claims.sub, identity.subject)
        assert.equal(claims.tv, identity.tokenVersion)
        assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
        assert.equal(claims.assurance_ref, reference)
        if (requestUrl.pathname === '/org/assurance/validate') {
          assert.equal(init?.method, 'POST')
          assert.deepEqual(JSON.parse(String(init?.body)), { assurance_ref: reference,
            org_id: identity.organizationId, team_id: identity.teamId })
        }
        const value = typeof body === 'function' ? await body(requestUrl, init) : body
        return value instanceof Response ? value : new Response(JSON.stringify(value), { status })
      }) as PinnedFetch,
    }),
    close: async () => {
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: identity.assuranceCredentialId } })
      await prisma.$disconnect()
      restoreEnvironment()
    },
  }
}
