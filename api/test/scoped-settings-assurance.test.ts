import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { UoaAssuranceUnavailableError, type PinnedFetch, type UoaAssuranceResolver } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

const orgId = '8ac10000-0000-4000-8000-000000000001'
const userId = '8ac10000-0000-4000-8000-000000000002'
const credentialId = '8ac10000-0000-4000-8000-000000000003'
const teamId = '8ac10000-0000-4000-8000-000000000004'
const otherTeamId = '8ac10000-0000-4000-8000-000000000005'
const key = 'inference.localAgents.enabled'
const identity = { subject: 'usr_owner', organizationId: 'org_fixture', teamId: 'team_fixture',
  tokenVersion: 7, assuranceCredentialId: credentialId }
const actor = AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId: orgId, teamId },
  actionContext: { requestId: 'scoped-settings-assurance', uoaIdentity: identity },
})
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const env = {
  UOA_BASE_URL: 'https://uoa.test', UOA_CLIENT_SECRET: 'fixture-secret', UOA_DOMAIN: 'nessie.test',
  UOA_CONFIG_URL: 'https://nessie.test/config.jwt', UOA_CONFIG_JWT_KID: 'fixture-key',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback',
}

type RequestOptions = {
  method?: 'GET' | 'PUT'
  available?: boolean
  bound?: boolean
  localRole?: 'owner' | 'admin' | 'member'
  scope?: 'team' | 'organization' | 'user'
  requestTeamId?: string
  teamInOrg?: boolean
  keys?: string
  organizationLocked?: boolean
}

const check = async (role: string, {
  available = true, method = 'GET', bound = true, localRole, scope = 'organization',
  requestTeamId, teamInOrg = true, keys = key, organizationLocked = false,
}: RequestOptions = {}) => {
  const previous = new Map(Object.keys(env).map(name => [name, process.env[name]]))
  Object.assign(process.env, env)
  let resolutions = 0
  let upstream = 0
  let transactions = 0
  let writes = 0
  let membershipReads = 0
  let settingReads = 0
  let saved: { key: string; scope: string; value: boolean; locked: boolean } | undefined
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
      return { externalOrgId: bound ? identity.organizationId : null }
    } },
    organizationMember: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, {
        where: { organizationId: orgId, userId, deactivatedAt: null }, select: { role: true },
      })
      membershipReads += 1
      return localRole ? { role: localRole } : null
    } },
    team: { findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) => {
      assert.equal(where.project.organizationId, orgId)
      return teamInOrg && [teamId, otherTeamId].includes(where.id) ? { id: where.id } : null
    } },
    scopedSetting: {
      findMany: async ({ where }: { where: unknown }) => {
        settingReads += 1
        assert.deepEqual(where, { key: { in: keys.split(',') }, organizationId: orgId,
          OR: [{ scope: 'organization' }, ...(scope === 'team' ? [{ scope: 'team', teamId }] : [])] })
        if (organizationLocked) return [{ key, scope: 'organization', value: false, locked: true }]
        return saved ? [saved] : []
      },
      findFirst: async () => null,
      create: async ({ data }: { data: NonNullable<typeof saved> }) => {
        assert.deepEqual(data, { organizationId: orgId, scope, key, teamId: scope === 'team' ? teamId : null,
          userId: null, value: true, locked: false, updatedByUserId: userId })
        writes += 1
        saved = data
      },
    },
    auditLog: { findFirst: async () => null, create: async () => ({}) },
    $executeRaw: async () => 1,
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      transactions += 1
      return callback(prisma)
    },
  } as unknown as PrismaClient
  const app = Fastify({ logger: false })
  registerScopedSettingsRoutes(app, { prisma, requireActorContext: () => actor,
    requireUserActor: () => true, uoaAssuranceResolver: resolver } as unknown as RouteDeps,
  { fetchImpl, resolveHost: async () => ['93.184.216.34'] })
  try {
    const query = new URLSearchParams({ scope, keys })
    if (requestTeamId) query.set('teamId', requestTeamId)
    const response = await app.inject(method === 'GET'
      ? { method, url: '/api/v1/workflows/settings/scoped?' + query }
      : { method, url: '/api/v1/workflows/settings/scoped/' + keys,
        payload: { scope, teamId: requestTeamId, value: true, locked: false } })
    if (method === 'PUT' && response.statusCode === 200) {
      const readBack = await app.inject({ method: 'GET', url: '/api/v1/workflows/settings/scoped?' + query })
      assert.equal(readBack.statusCode, 200)
      assert.deepEqual(readBack.json().data.settings, response.json().data.settings)
    }
    return { status: response.statusCode, body: response.json(),
      resolutions, upstream, writes, membershipReads, settingReads, transactions }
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
  const result = await check('member', { localRole: 'owner' })
  assert.equal(result.status, 403)
  assert.equal(result.resolutions, 1)
  assert.equal(result.body.error.code, 'ORGANIZATION_ADMIN_REQUIRED')
})

test('unavailable original assurance keeps policy reads unavailable without local-role fallback', async () => {
  const result = await check('owner', { available: false, localRole: 'owner' })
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
    const result = await check(role, { available, method: 'PUT', localRole: 'owner' })
    assert.equal(result.status, status)
    assert.equal(result.resolutions, 1)
    assert.equal(result.upstream, available ? 1 : 0)
    assert.equal(result.writes, 0)
    assert.equal(result.transactions, 0)
    assert.equal(result.body.error.code, code)
  })
}

for (const method of ['GET', 'PUT'] as const) {
  for (const scope of ['organization', 'team'] as const) {
    test(`UOA admin can ${method} the ${scope} policy without a local membership`, async () => {
      const result = await check('admin', { method, scope, requestTeamId: scope === 'team' ? teamId : otherTeamId })
      assert.equal(result.status, 200)
      assert.equal(result.membershipReads, 0)
      assert.equal(result.upstream, method === 'PUT' ? 2 : 1)
      assert.equal(result.writes, method === 'PUT' ? 1 : 0)
      assert.equal(result.body.data.settings[0].value, method === 'PUT' ? true : null)
      assert.equal(result.body.data.settings[0].setAtScope, method === 'PUT' ? scope : null)
    })
  }

  test(`${method} refuses a sibling team or a team outside the organisation before policy access`, async () => {
    for (const options of [{ requestTeamId: otherTeamId }, { requestTeamId: teamId, teamInOrg: false }]) {
      const result = await check('admin', { method, scope: 'team', ...options })
      assert.equal(result.status, 404)
      assert.equal(result.transactions, 0)
      assert.equal(result.settingReads, 0)
      assert.equal(result.writes, 0)
    }
  })

  test(`${method} checks the active local role for an unbound organisation`, async () => {
    for (const localRole of ['owner', 'admin', 'member', undefined] as const) {
      const allowed = localRole === 'owner' || localRole === 'admin'
      const result = await check('owner', { method, bound: false, ...(localRole && { localRole }) })
      assert.equal(result.status, allowed ? 200 : 403)
      assert.equal(result.upstream, 0)
      assert.equal(result.writes, allowed && method === 'PUT' ? 1 : 0)
    }
  })
}

test('personal policy, mixed keys and unrelated settings retain their local membership gate on unbound organisations', async () => {
  for (const options of [
    { bound: false, scope: 'user' }, { bound: false, method: 'PUT', scope: 'user' },
    { bound: false, keys: key + ',other' }, { bound: false, keys: 'other' },
    { bound: false, method: 'PUT', keys: 'other' },
  ] as const) {
    const result = await check('admin', options)
    assert.equal(result.status, 403)
    assert.equal(result.body.error.code, 'FORBIDDEN')
    assert.equal(result.upstream, 0)
    assert.equal(result.settingReads, 0)
    assert.equal(result.writes, 0)
  }
})

test('the selected team cannot override a locked organisation policy', async () => {
  const result = await check('admin', { method: 'PUT', scope: 'team', requestTeamId: teamId, organizationLocked: true })
  assert.equal(result.status, 409)
  assert.equal(result.writes, 0)
})
