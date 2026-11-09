import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { UoaAssuranceUnavailableError, type PinnedFetch, type UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

const orgId = '8ac10000-0000-4000-8000-000000000001'
const userId = '8ac10000-0000-4000-8000-000000000002'
const credentialId = '8ac10000-0000-4000-8000-000000000003'
const key = 'inference.localAgents.enabled'
const identity = { subject: 'usr_owner', organizationId: 'org_fixture', teamId: 'team_fixture',
  tokenVersion: 7, assuranceCredentialId: credentialId }
const actor: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId: orgId, projectId: null, teamId: null },
  actionContext: { requestId: 'scoped-settings-assurance', uoaIdentity: identity },
}
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const env = {
  UOA_BASE_URL: 'https://uoa.test', UOA_CLIENT_SECRET: 'fixture-secret', UOA_DOMAIN: 'nessie.test',
  UOA_CONFIG_URL: 'https://nessie.test/config.jwt', UOA_CONFIG_JWT_KID: 'fixture-key',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback',
}

const check = async (role: string, available = true, method: 'GET' | 'PUT' = 'GET') => {
  const previous = new Map(Object.keys(env).map(name => [name, process.env[name]]))
  Object.assign(process.env, env)
  let resolutions = 0
  let upstream = 0
  let writes = 0
  const resolver: UoaAssuranceResolver = async scope => {
    resolutions += 1
    assert.deepEqual({ subject: scope.subject, organizationId: scope.organizationId,
      teamId: scope.teamId, tokenVersion: scope.tokenVersion, assuranceCredentialId: scope.assuranceCredentialId },
    identity)
    if (!available) throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_INVALID')
    return 'fixture-original-assurance-reference'
  }
  const fetchImpl: PinnedFetch = (async (url, init) => {
    upstream += 1
    assert.equal(new URL(String(url)).pathname, '/org/me')
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
    assert.ok(assertion)
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
    assert.equal(claims.assurance_ref, 'fixture-original-assurance-reference')
    return new Response(JSON.stringify({ ok: true, org: { org_id: identity.organizationId, org_role: role } }),
      { status: 200, headers: { 'content-type': 'application/json' } })
  }) as PinnedFetch
  const prisma = {
    organization: { findUnique: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: orgId }, select: { externalOrgId: true } })
      return { externalOrgId: identity.organizationId }
    } },
    organizationMember: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, {
        where: { organizationId: orgId, userId, deactivatedAt: null }, select: { role: true },
      })
      return { role: 'owner' }
    } },
    scopedSetting: { findMany: async () => [] },
    $transaction: async () => {
      writes += 1
      throw new Error('A denied policy write must not reach persistence')
    },
  } as unknown as PrismaClient
  const app = Fastify({ logger: false })
  registerScopedSettingsRoutes(app, { prisma, requireActorContext: () => actor,
    requireUserActor: () => true, uoaAssuranceResolver: resolver } as unknown as RouteDeps,
  { fetchImpl, resolveHost: async () => ['93.184.216.34'] })
  try {
    const response = await app.inject(method === 'GET'
      ? { method, url: '/api/settings/scoped?scope=organization&keys=' + key }
      : { method, url: '/api/settings/scoped/' + key, payload: { scope: 'organization', value: true, locked: false } })
    return { status: response.statusCode, body: response.json(), resolutions, upstream, writes }
  } finally {
    await app.close()
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

test('local model policy reads use the API instance assurance resolver for live UOA admin access', async () => {
  const result = await check('admin')
  assert.equal(result.status, 200)
  assert.equal(result.resolutions, 1)
  assert.equal(result.upstream, 1)
  assert.equal(result.body.data.settings[0].canEdit, true)
})

test('a live UOA member cannot acquire policy access from an old local owner role', async () => {
  const result = await check('member')
  assert.equal(result.status, 403)
  assert.equal(result.resolutions, 1)
  assert.equal(result.body.error.code, 'ORGANIZATION_ADMIN_REQUIRED')
})

test('unavailable original assurance keeps policy reads unavailable without local-role fallback', async () => {
  const result = await check('owner', false)
  assert.equal(result.status, 503)
  assert.equal(result.resolutions, 1)
  assert.equal(result.upstream, 0)
  assert.equal(result.body.error.code, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE')
})

for (const [role, available, status, code] of [
  ['member', true, 403, 'ORGANIZATION_ADMIN_REQUIRED'],
  ['owner', false, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE'],
] as const) {
  test(`policy writes refuse ${role} with assurance available=${available} before persistence`, async () => {
    const result = await check(role, available, 'PUT')
    assert.equal(result.status, status)
    assert.equal(result.resolutions, 1)
    assert.equal(result.upstream, available ? 1 : 0)
    assert.equal(result.writes, 0)
    assert.equal(result.body.error.code, code)
  })
}
