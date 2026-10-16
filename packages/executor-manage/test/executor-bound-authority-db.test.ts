import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'

import { canViewExecutor, executorHasLiveTeamEntitlement, resolveExecutorHumanAccess,
  prepareExecutorAuthorizationReadForSubject, resolveExecutorActorEntitlements } from '../src/executor-access.js'
import { leaseTestPrisma } from './lease-fixture.js'

const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyPem = pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString()
const privateKeyB64 = Buffer.from(privateKeyPem).toString('base64')

const responseDeps = (org: Record<string, unknown>): ResolveLiveEntitlementsDeps => ({
  fetchImpl: async () => new Response(JSON.stringify({ org }), { status: 200 }) as never,
  resolveHost: async () => ['93.184.216.34'] as never,
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound executor access follows live UOA team authority and refuses stale local grants', async () => {
  const prisma = leaseTestPrisma()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const externalOrgId = `uoa-org-${randomUUID()}`
  const externalTeamA = `uoa-team-a-${randomUUID()}`
  const externalTeamB = `uoa-team-b-${randomUUID()}`
  const subject = `uoa-subject-${randomUUID()}`
  const teamAId = randomUUID()
  const teamBId = randomUUID()
  const projectAId = randomUUID()
  const projectBId = randomUUID()
  const executorId = randomUUID()
  const productProjectId = randomUUID()
  const identity: UoaSessionIdentity = {
    organizationId: externalOrgId, teamId: externalTeamA, subject, tokenVersion: 11,
  }
  const previousEnvironment = { ...process.env }
  process.env.UOA_DOMAIN = 'nessie.example.test'
  process.env.UOA_CONFIG_URL = 'https://nessie.example.test/config'
  process.env.UOA_CONFIG_JWT_KID = 'executor-bound-db-test'
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = privateKeyB64
  process.env.UOA_CLIENT_SECRET = 'test-only'
  process.env.UOA_BASE_URL = 'https://uoa.example.test'

  try {
    await prisma.user.create({ data: { id: userId, uoaSub: subject } })
    await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
    await prisma.productAccountLink.create({ data: {
      organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject,
      uoaTokenVersion: identity.tokenVersion, activeOrgId: externalOrgId, activeTeamId: externalTeamA,
    } })

    await prisma.project.createMany({ data: [
      { id: projectAId, organizationId, name: null },
      { id: projectBId, organizationId, name: null },
    ] })
    await prisma.team.createMany({ data: [
      { id: teamAId, projectId: projectAId, name: null, externalOrgId, externalTeamId: externalTeamA },
      { id: teamBId, projectId: projectBId, name: null, externalOrgId, externalTeamId: externalTeamB },
    ] })
    await prisma.project.update({ where: { id: projectAId }, data: { teamId: teamAId } })
    await prisma.project.update({ where: { id: projectBId }, data: { teamId: teamBId } })

    // A product-owned project grant survives in a bound tenant, but cannot add
    // a UOA team membership or organization role.
    await prisma.project.create({ data: {
      id: productProjectId, organizationId, teamId: teamAId, name: 'Product project',
    } })
    await prisma.projectMember.create({ data: { projectId: productProjectId, userId, role: 'owner' } })
    await prisma.executor.create({ data: {
      id: executorId, organizationId, pairingOwnerUserId: userId, pairingTeamId: externalTeamA,
      label: 'Bound executor', scopeKind: 'organization', status: 'online', lastSeenAt: new Date(),
    } })

    const current = responseDeps({
      org_id: externalOrgId, org_role: 'member', teams: [externalTeamA],
      team_roles: { [externalTeamA]: 'member' },
    })
    const currentRead = await prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, current)
    assert.ok(currentRead)
    assert.deepEqual(await resolveExecutorActorEntitlements(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, currentRead), {
      kind: 'uoa', organizationId, organizationRole: 'member', teamIds: [teamAId],
      teamRoles: { [externalTeamA]: 'member' }, userId,
    })
    assert.equal(await executorHasLiveTeamEntitlement(prisma, {
      organizationId, teamId: teamAId, userId, uoaIdentity: identity,
    }, currentRead), true)
    assert.equal(await executorHasLiveTeamEntitlement(prisma, {
      organizationId, teamId: teamBId, userId, uoaIdentity: identity,
    }, currentRead), false, 'distinct external team IDs preserve the selected-team boundary')

    const access = await resolveExecutorHumanAccess(prisma, organizationId, userId, {
      id: executorId, projectId: null, scopeKind: 'organization',
    }, currentRead, identity)
    assert.equal(access.organizationRole, 'member', 'live UOA role wins without a local membership row')
    assert.equal(canViewExecutor({ id: executorId, projectId: null, scopeKind: 'organization' }, access), true)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId, userId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: teamAId, userId } }), 0)

    // The database guards prevent a stale projection from being reintroduced;
    // exact-team authorization also remains false while the genuine product
    // project grant is retained.
    await assert.rejects(prisma.organizationMember.create({ data: {
      organizationId, userId, role: 'owner',
    } }), (error: unknown) => error instanceof Error
      && error.message.includes('bound organization membership is owned by UOA'))
    await assert.rejects(prisma.teamMember.create({ data: { teamId: teamAId, userId, role: 'admin' } }),
      (error: unknown) => error instanceof Error && error.message.includes('bound team membership is owned by UOA'))
    assert.equal(await prisma.projectMember.count({ where: { projectId: productProjectId, userId } }), 1)

    const revoked = await prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, responseDeps({ org_id: externalOrgId, org_role: 'member', teams: [], team_roles: {} }))
    assert.ok(revoked)
    assert.equal(await executorHasLiveTeamEntitlement(prisma, {
      organizationId, teamId: teamAId, userId, uoaIdentity: identity,
    }, revoked), false, 'a retained project grant cannot restore a revoked UOA team entitlement')

    await assert.rejects(prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, { ...responseDeps({}), fetchImpl: async () => new Response('unavailable', { status: 503 }) }),
    (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
  } finally {
    try {
      await prisma.executor.deleteMany({ where: { id: executorId } })
      await prisma.projectMember.deleteMany({ where: { projectId: productProjectId } })
      await prisma.project.updateMany({ where: { id: { in: [projectAId, projectBId, productProjectId] } },
        data: { teamId: null } })
      await prisma.team.deleteMany({ where: { id: { in: [teamAId, teamBId] } } })
      await prisma.project.deleteMany({ where: { id: { in: [projectAId, projectBId, productProjectId] } } })
      await prisma.productAccountLink.deleteMany({ where: { organizationId, userId } })
      await prisma.organizationPrincipal.deleteMany({ where: { organizationId, userId } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally {
      await prisma.$disconnect()
      for (const key of Object.keys(process.env)) if (!(key in previousEnvironment)) delete process.env[key]
      Object.assign(process.env, previousEnvironment)
    }
  }
})
