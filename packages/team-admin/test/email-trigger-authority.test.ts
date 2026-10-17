import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareEmailTriggerAuthority } from '../src/email-trigger-authority.js'

const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const organizationId = '10000000-0000-4000-8000-000000000001'
const teamId = '10000000-0000-4000-8000-000000000002'
const userId = '10000000-0000-4000-8000-000000000003'
const viewer = { organizationId, teamId, userId, isManager: true }
const identity = { organizationId: 'uoa-org', teamId: 'uoa-team', subject: 'subject', tokenVersion: 4 }
const actor = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] }, tenant: { organizationId, teamId },
  actionContext: { effectiveUserId: userId, uoaIdentity: identity } } as AuthorizedActionContext
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture',
  configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
  privateKeyPem: key.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }

const fixture = () => {
  let epoch = 4
  let locked = false
  let requests = 0
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'subject', uoaTokenVersion: epoch }) },
    team: { findMany: async ({ where }: { where: {
      externalOrgId: string
      externalTeamId: { in: string[] }
      project: { organizationId: string }
    } }) => {
      assert.equal(where.externalOrgId, 'uoa-org')
      assert.equal(where.project.organizationId, organizationId)
      return where.externalTeamId.in.includes('uoa-team') ? [{ id: teamId }] : []
    } },
    organizationMember: { findUnique: async () => { throw new Error('Bound identity never reads local role authority') } },
  } as unknown as PrismaClient
  const deps = (role = 'member', teams = ['uoa-team']): ResolveLiveEntitlementsDeps => ({ settings,
    resolveHost: async () => ['8.8.8.8'] as never, fetchImpl: (async () => {
      assert.equal(locked, false, 'UOA is read before the write lock')
      requests++
      return new Response(JSON.stringify({ org: { org_id: 'uoa-org', org_role: role, teams } }), { status: 200 })
    }) as never })
  return { prisma, deps, lock: () => { locked = true }, revoke: () => { epoch++ }, requests: () => requests }
}

test('email setup pins fresh UOA role and team before a lock and rechecks the same proof without HTTP', async () => {
  const h = fixture()
  const authority = await prepareEmailTriggerAuthority(h.prisma, viewer, actor, h.deps())
  h.lock()
  assert.equal((await authority.viewer(h.prisma))?.isManager, false, 'stale owner claim cannot manage shared email')
  assert.equal((await authority.viewer(h.prisma))?.uoaMembershipVerified, true,
    'private agent visibility consumes verified live membership rather than a local membership mirror')
  assert.equal((await authority.decision(h.prisma)).status, 'allowed')
  assert.equal(h.requests(), 1)
  h.revoke()
  assert.equal(await authority.viewer(h.prisma), null, 'a changed identity epoch invalidates the prepared proof')
  assert.equal(h.requests(), 1, 'revocation never refetches authority under the lock')
})

test('email setup fails closed for revoked team, missing asserted identity and UOA outage', async () => {
  const h = fixture()
  const revoked = await prepareEmailTriggerAuthority(h.prisma, viewer, actor, h.deps('owner', []))
  assert.equal(await revoked.viewer(h.prisma), null)
  const missing = { ...actor, actionContext: { ...actor.actionContext, uoaIdentity: undefined } }
  await assert.rejects(prepareEmailTriggerAuthority(h.prisma, viewer, missing, h.deps('owner')), /no longer available/)
  await assert.rejects(prepareEmailTriggerAuthority(h.prisma, viewer, actor, { ...h.deps(),
    fetchImpl: (async () => { throw new Error('Controlled upstream failure') }) as never }), /could not be checked/)
})
