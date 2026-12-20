import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import {
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  UoaAssuranceUnavailableError,
  type PinnedFetch,
  type UoaAssuranceResolver,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import {
  AGENT_AVATAR_STYLE_SETTING_KEY,
  DEFAULT_AGENT_AVATAR_STYLE,
  PERSON_COLOUR_SETTING_KEY,
  TIME_ZONE_SETTING_KEY,
} from '@nessie/schemas'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

const orgId = '8ac50000-0000-4000-8000-000000000001'
const userId = '8ac50000-0000-4000-8000-000000000002'
const credentialId = '8ac50000-0000-4000-8000-000000000003'
const teamId = '8ac50000-0000-4000-8000-000000000004'
const siblingTeamId = '8ac50000-0000-4000-8000-000000000005'

const identity = {
  subject: 'usr_uoa_member',
  organizationId: 'org_uoa_fixture',
  teamId: 'team_uoa_fixture',
  tokenVersion: 3,
  assuranceCredentialId: credentialId,
}

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()

const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'fixture-secret',
  UOA_DOMAIN: 'nessie.test',
  UOA_CONFIG_URL: 'https://nessie.test/config.jwt',
  UOA_CONFIG_JWT_KID: 'fixture-key',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks',
  UOA_REDIRECT_URL: 'https://nessie.test/callback',
}

type StoredRow = {
  key: string
  scope: 'organization' | 'team' | 'user'
  teamId: string | null
  userId: string | null
  value: unknown
  locked: boolean
}

type RunOptions = {
  method?: 'GET' | 'PUT'
  bound?: boolean
  uoaRole?: 'owner' | 'admin' | 'member'
  actorRole?: 'owner' | 'admin' | 'member'
  localRole?: 'owner' | 'admin' | 'member'
  localTeamMember?: boolean
  uoaIdentity?: typeof identity | null
  assuranceAvailable?: boolean
  scope?: 'organization' | 'team' | 'user'
  keys?: string
  requestTeamId?: string
  value?: unknown
  locked?: boolean
  seedRows?: StoredRow[]
}

const runRequest = async ({
  method = 'GET',
  bound = true,
  uoaRole = 'member',
  actorRole = uoaRole,
  localRole,
  localTeamMember = false,
  uoaIdentity = bound ? identity : null,
  assuranceAvailable = true,
  scope = 'user',
  keys = TIME_ZONE_SETTING_KEY,
  requestTeamId,
  value = { timeZone: 'Europe/Prague' },
  locked = false,
  seedRows = [],
}: RunOptions = {}) => {
  const previous = new Map(Object.keys(uoaEnv).map((name) => [name, process.env[name]]))
  Object.assign(process.env, uoaEnv)

  const rows: StoredRow[] = [...seedRows]
  let membershipReads = 0
  let teamMembershipFilters = 0
  let upstream = 0
  let writes = 0

  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: [actorRole] },
    tenant: { organizationId: orgId, teamId },
    actionContext: {
      requestId: 'scoped-settings-uoa-member',
      ...(uoaIdentity ? { uoaIdentity } : {}),
    },
  })

  const resolver: UoaAssuranceResolver = async () => {
    if (!assuranceAvailable) throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_INVALID')
    return 'fixture-original-assurance-reference'
  }

  const fetchImpl: PinnedFetch = (async () => {
    upstream += 1
    return new Response(JSON.stringify({ ok: true, org: { org_id: identity.organizationId, org_role: uoaRole } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as PinnedFetch

  const matchesClause = (row: StoredRow, clause: Record<string, unknown>): boolean => {
    if (clause.scope !== row.scope) return false
    if ('teamId' in clause && row.teamId !== clause.teamId) return false
    if ('userId' in clause && row.userId !== clause.userId) return false
    return true
  }

  const prisma = {
    organization: {
      findUnique: async () => ({ externalOrgId: bound ? identity.organizationId : null }),
    },
    organizationMember: {
      findFirst: async () => {
        membershipReads += 1
        return localRole ? { role: localRole } : null
      },
    },
    team: {
      findFirst: async ({ where }: { where: { id: string; members?: unknown; project?: { organizationId: string } } }) => {
        if (where.members) {
          teamMembershipFilters += 1
          return localTeamMember && where.id === teamId ? { id: where.id } : null
        }
        return [teamId, siblingTeamId].includes(where.id) ? { id: where.id } : null
      },
    },
    scopedSetting: {
      findMany: async ({ where }: { where: { key: { in: string[] }; OR: Array<Record<string, unknown>> } }) =>
        rows.filter((row) => where.key.in.includes(row.key) && where.OR.some((clause) => matchesClause(row, clause))),
      findFirst: async ({ where }: { where: { key: string; scope: string; teamId: string | null; userId: string | null } }) =>
        rows.find((row) =>
          row.key === where.key && row.scope === where.scope
          && row.teamId === where.teamId && row.userId === where.userId) ?? null,
      create: async ({ data }: { data: StoredRow }) => {
        writes += 1
        rows.push({
          key: data.key,
          scope: data.scope,
          teamId: data.teamId,
          userId: data.userId,
          value: data.value,
          locked: data.locked,
        })
      },
      update: async ({ data }: { data: { value: unknown; locked: boolean } }) => {
        writes += 1
        if (rows[0]) {
          rows[0].value = data.value
          rows[0].locked = data.locked
        }
      },
    },
    auditLog: { findFirst: async () => null, create: async () => ({}) },
    $executeRaw: async () => 1,
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerScopedSettingsRoutes(
    app,
    {
      prisma,
      requireActorContext: () => actor,
      requireUserActor: () => true,
      uoaAssuranceResolver: resolver,
    } as unknown as RouteDeps,
    { fetchImpl, resolveHost: async () => ['93.184.216.34'] },
  )

  try {
    const query = new URLSearchParams({ scope, keys })
    if (requestTeamId) query.set('teamId', requestTeamId)
    const response = await app.inject(
      method === 'GET'
        ? { method, url: `/api/v1/workflows/settings/scoped?${query}` }
        : {
            method,
            url: `/api/v1/workflows/settings/scoped/${keys}`,
            payload: { scope, teamId: requestTeamId, value, locked },
          },
    )
    return {
      status: response.statusCode,
      body: response.json(),
      membershipReads,
      teamMembershipFilters,
      upstream,
      writes,
      rows,
    }
  } finally {
    await app.close()
    for (const [name, previousValue] of previous) {
      if (previousValue === undefined) delete process.env[name]
      else process.env[name] = previousValue
    }
  }
}

test('a newly joined UOA member without local OrganizationMember or TeamMember rows can GET and PUT personal settings', async () => {
  for (const [key, value] of [
    [TIME_ZONE_SETTING_KEY, { timeZone: 'Europe/Prague' }],
    [PERSON_COLOUR_SETTING_KEY, 'violet'],
    ['appearance.density', 'compact'],
  ] as const) {
    const read = await runRequest({ method: 'GET', scope: 'user', keys: key, requestTeamId: teamId })
    assert.equal(read.status, 200, `GET ${key} must succeed for a UOA member without local membership`)
    assert.equal(read.membershipReads, 0)
    assert.equal(read.teamMembershipFilters, 0)
    assert.equal(read.upstream, 0)

    const write = await runRequest({ method: 'PUT', scope: 'user', keys: key, requestTeamId: teamId, value })
    assert.equal(write.status, 200, `PUT ${key} must succeed for a UOA member without local membership`)
    assert.equal(write.membershipReads, 0)
    assert.equal(write.teamMembershipFilters, 0)
    assert.equal(write.upstream, 0)
    assert.equal(write.writes, 1)
    assert.deepEqual(write.body.data.settings[0].value, value)
    assert.equal(write.body.data.settings[0].setAtScope, 'user')
  }
})

test('a UOA member personal cascade honours selected-team defaults and locks without local TeamMember rows, and drops sibling teams', async () => {
  const teamDefault: StoredRow = {
    key: TIME_ZONE_SETTING_KEY,
    scope: 'team',
    teamId,
    userId: null,
    value: { timeZone: 'Europe/London' },
    locked: false,
  }
  const siblingDefault: StoredRow = {
    key: TIME_ZONE_SETTING_KEY,
    scope: 'team',
    teamId: siblingTeamId,
    userId: null,
    value: { timeZone: 'Asia/Tokyo' },
    locked: false,
  }
  const ownTeam = await runRequest({
    method: 'GET',
    scope: 'user',
    keys: TIME_ZONE_SETTING_KEY,
    requestTeamId: teamId,
    seedRows: [teamDefault, siblingDefault],
  })
  assert.equal(ownTeam.status, 200)
  assert.deepEqual(ownTeam.body.data.settings[0].value, { timeZone: 'Europe/London' })
  assert.equal(ownTeam.body.data.settings[0].setAtScope, 'team')

  const siblingProbe = await runRequest({
    method: 'GET',
    scope: 'user',
    keys: TIME_ZONE_SETTING_KEY,
    requestTeamId: siblingTeamId,
    seedRows: [teamDefault, siblingDefault],
  })
  assert.equal(siblingProbe.status, 200)
  assert.equal(siblingProbe.body.data.settings[0].value, null)
  assert.equal(siblingProbe.body.data.settings[0].setAtScope, null)

  const lockedTeamWrite = await runRequest({
    method: 'PUT',
    scope: 'user',
    keys: 'appearance.density',
    requestTeamId: teamId,
    value: 'compact',
    seedRows: [{
      key: 'appearance.density',
      scope: 'team',
      teamId,
      userId: null,
      value: 'comfortable',
      locked: true,
    }],
  })
  assert.equal(lockedTeamWrite.status, 409)
  assert.equal(lockedTeamWrite.writes, 0)
})

test('a UOA member without local membership is still refused on team and organisation scopes and admin-authored personal keys', async () => {
  for (const method of ['GET', 'PUT'] as const) {
    for (const scope of ['team', 'organization'] as const) {
      const result = await runRequest({
        method,
        scope,
        keys: TIME_ZONE_SETTING_KEY,
        requestTeamId: scope === 'team' ? teamId : undefined,
        uoaRole: 'member',
        value: { timeZone: 'Europe/Prague' },
      })
      assert.equal(result.status, 403, `${method} ${scope} must stay 403 for a UOA member`)
      assert.equal(result.body.error.code, 'FORBIDDEN')
      assert.equal(result.membershipReads, 0)
      assert.equal(result.writes, 0)
    }
  }

  const adminKeyRead = await runRequest({
    method: 'GET',
    scope: 'user',
    keys: LOCAL_INFERENCE_ENABLED_SETTING_KEY,
    uoaRole: 'member',
  })
  assert.equal(adminKeyRead.status, 403)
  assert.equal(adminKeyRead.body.error.code, 'ORGANIZATION_ADMIN_REQUIRED')
})

test('a UOA org admin without a local OrganizationMember row can read and write team and organisation settings', async () => {
  for (const method of ['GET', 'PUT'] as const) {
    for (const scope of ['team', 'organization'] as const) {
      const result = await runRequest({
        method,
        scope,
        keys: AGENT_AVATAR_STYLE_SETTING_KEY,
        requestTeamId: scope === 'team' ? teamId : undefined,
        uoaRole: 'admin',
        value: DEFAULT_AGENT_AVATAR_STYLE,
      })
      assert.equal(result.status, 200, `${method} ${scope} must succeed for a live UOA admin`)
      assert.equal(result.membershipReads, 0)
      assert.equal(result.upstream, 1)
      assert.equal(result.writes, method === 'PUT' ? 1 : 0)
      if (method === 'PUT') {
        assert.deepEqual(result.body.data.settings[0].value, DEFAULT_AGENT_AVATAR_STYLE)
        assert.equal(result.body.data.settings[0].setAtScope, scope)
      }
    }
  }

  const unavailable = await runRequest({
    method: 'PUT',
    scope: 'organization',
    keys: AGENT_AVATAR_STYLE_SETTING_KEY,
    uoaRole: 'admin',
    assuranceAvailable: false,
    value: DEFAULT_AGENT_AVATAR_STYLE,
  })
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.body.error.code, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE')
  assert.equal(unavailable.writes, 0)
})

test('a UOA-bound organisation rejects requests missing a matching UOA identity', async () => {
  const missingIdentity = await runRequest({
    method: 'GET',
    scope: 'user',
    keys: TIME_ZONE_SETTING_KEY,
    uoaIdentity: null,
  })
  assert.equal(missingIdentity.status, 403)
  assert.equal(missingIdentity.body.error.code, 'FORBIDDEN')

  const wrongOrg = await runRequest({
    method: 'PUT',
    scope: 'user',
    keys: TIME_ZONE_SETTING_KEY,
    uoaIdentity: { ...identity, organizationId: 'org_other' },
  })
  assert.equal(wrongOrg.status, 403)
  assert.equal(wrongOrg.body.error.code, 'FORBIDDEN')
  assert.equal(wrongOrg.writes, 0)
})

test('an unbound local organisation preserves its local OrganizationMember and TeamMember checks', async () => {
  const inactive = await runRequest({
    bound: false,
    method: 'GET',
    scope: 'user',
    keys: TIME_ZONE_SETTING_KEY,
  })
  assert.equal(inactive.status, 403)
  assert.equal(inactive.membershipReads, 1)

  const activeLocal = await runRequest({
    bound: false,
    localRole: 'member',
    localTeamMember: true,
    method: 'GET',
    scope: 'user',
    keys: TIME_ZONE_SETTING_KEY,
    requestTeamId: teamId,
    seedRows: [{
      key: TIME_ZONE_SETTING_KEY,
      scope: 'team',
      teamId,
      userId: null,
      value: { timeZone: 'Europe/Berlin' },
      locked: false,
    }],
  })
  assert.equal(activeLocal.status, 200)
  assert.equal(activeLocal.membershipReads, 1)
  assert.equal(activeLocal.teamMembershipFilters, 1)
  assert.deepEqual(activeLocal.body.data.settings[0].value, { timeZone: 'Europe/Berlin' })
})
