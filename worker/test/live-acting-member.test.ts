import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { resolveActingMember, resolveLiveActingMember } from '../src/run/pa-tools/access.js'
import { RunAuthorityUnavailableError } from '../src/run/run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const organizationId = '10000000-0000-4000-8000-000000000001'
const teamId = '10000000-0000-4000-8000-000000000002'
const userId = '10000000-0000-4000-8000-000000000003'
const identity = { organizationId: 'uoa-org', teamId: 'uoa-team', subject: 'subject', tokenVersion: 4 }
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture',
  configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
  privateKeyPem: key.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }
type Context = Parameters<typeof resolveLiveActingMember>[0]

const fixture = (local = false, deactivated = false): Context => ({
  channel: { organizationId, owningTeamId: teamId },
  actorContext: { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { effectiveUserId: userId, uoaIdentity: identity } },
  prisma: {
    organization: { findUnique: async () => ({ externalOrgId: local ? null : 'uoa-org' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'subject', uoaTokenVersion: 4 }) },
    team: { findMany: async ({ where }: { where: {
      externalOrgId: string; externalTeamId: { in: string[] }; project: { organizationId: string }
    } }) => where.externalOrgId === identity.organizationId && where.project.organizationId === organizationId
      && where.externalTeamId.in.includes(identity.teamId) ? [{ id: teamId }] : [] },
    organizationMember: {
      findFirst: async () => {
        assert.equal(local, true, 'bound authority never reads the local membership mirror')
        return deactivated ? null : { id: 'member' }
      },
      findUnique: async () => {
        assert.equal(local, true, 'bound roles never come from the local membership mirror')
        return { role: 'admin', deactivatedAt: deactivated ? new Date() : null }
      },
    },
  } as unknown as PrismaClient,
} as unknown as Pick<BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'channel'>)

const deps = (role = 'member', teams = ['uoa-team']): ResolveLiveEntitlementsDeps => ({
  settings, resolveHost: async () => ['8.8.8.8'] as never,
  fetchImpl: (async () => new Response(JSON.stringify({ org: {
    org_id: 'uoa-org', org_role: role, teams,
  } }), { status: 200 })) as never,
})

test('fresh UOA role replaces stale owner claims without reading a local mirror', async () => {
  const member = await resolveLiveActingMember(fixture(), deps())
  assert.equal(member.role, 'member')
  assert.equal(member.isOrganizationAdmin, false)
  assert.deepEqual(member.actorContext.actor.roles, ['member'])
  assert.equal(member.actorContext.actor.actorId, userId)
  assert.equal(member.actorContext.tenant.teamId, teamId)
  const defaultMember = await resolveActingMember(fixture(), deps())
  assert.equal(defaultMember.role, 'member')
  assert.deepEqual(defaultMember.actorContext.actionContext.uoaTeamRoles, {})
  assert.equal((await resolveLiveActingMember(fixture(), deps('admin'))).isOrganizationAdmin, true)
})

test('revoked selected team or missing asserted identity fails closed', async () => {
  await assert.rejects(resolveLiveActingMember(fixture(), deps('owner', [])), /current organisation or team access/)
  const missing = fixture()
  delete missing.actorContext.actionContext.uoaIdentity
  await assert.rejects(resolveLiveActingMember(missing, deps('owner')), /current organisation or team access/)
})

test('unavailable UOA is not a local-authority fallback', async () => {
  await assert.rejects(resolveLiveActingMember(fixture(), { ...deps(),
    fetchImpl: (async () => { throw new Error('Controlled upstream unavailable') }) as never,
  }), RunAuthorityUnavailableError)
})

test('genuine unbound local mode retains current local roles and revocation', async () => {
  const local = await resolveLiveActingMember(fixture(true), { uoaConfigured: false })
  assert.equal(local.role, 'admin')
  await assert.rejects(resolveLiveActingMember(fixture(true, true), { uoaConfigured: false }), /current organisation/)
  await assert.rejects(resolveLiveActingMember(fixture(true), { uoaConfigured: true }), /current organisation/)
})
