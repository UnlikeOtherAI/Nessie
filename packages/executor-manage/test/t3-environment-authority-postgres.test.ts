import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  admitT3EnvironmentScope, connectT3Environment, listT3Environments, readT3Environment,
  renewT3EnvironmentAdmission,
} from '../src/t3-session/environments/index.js'
import { leaseTestPrisma } from './lease-fixture.js'
import { seedT3EnvironmentWorld } from './t3-environment-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_ENVIRONMENT_REQUIRES_MIGRATED_ISOLATED_DATABASE')
const origin = 'https://api.nessie.test'
const denied = { code: 'T3_ENVIRONMENT_NOT_FOUND' }

test('directory preserves exact identities and offline entries without a private-admin or shared-session bypass', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const owner = (await world.actorFor(world.holderId))!
    const admin = (await world.actorFor(world.adminId))!
    const reader = (await world.actorFor(world.memberId))!
    const listed = await listT3Environments(prisma, owner, origin)
    assert.equal(listed.environments.length, 1)
    assert.equal(listed.environments[0]?.environmentId, world.environmentId)
    assert.equal(listed.environments[0]?.availability, 'transport_unbound')
    assert.equal(listed.environments[0]?.connectable, false)
    assert.deepEqual(await listT3Environments(prisma, admin, origin), { environments: [] })
    assert.deepEqual(await listT3Environments(prisma, reader, origin), { environments: [] })
    await assert.rejects(listT3Environments(prisma, JSON.parse(JSON.stringify(owner)), origin),
      { code: 'T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE' })
    await assert.rejects(readT3Environment(prisma, reader, origin, world.routeKey), denied)
    await assert.rejects(connectT3Environment(prisma, reader, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), denied)
    await prisma.executor.update({ where: { id: world.executorId }, data: { status: 'offline' } })
    assert.equal((await listT3Environments(prisma, owner, origin)).environments[0]?.availability, 'offline')
    await assert.rejects(connectT3Environment(prisma, owner, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), { code: 'T3_ENVIRONMENT_OFFLINE' })
    const ambientProject = { ...owner, tenant: { ...owner.tenant, projectId: randomUUID() } }
    assert.equal((await listT3Environments(prisma, ambientProject, origin)).environments.length, 1)
    await assert.rejects(listT3Environments(prisma, {
      ...owner, tenant: { ...owner.tenant, teamId: randomUUID() },
    }, origin), { code: 'T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE' })
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: world.organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: world.teamId } }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

test('shared admission is exact-thread read-only and renewal consumes current human, share, epoch and source fences', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const owner = (await world.actorFor(world.holderId))!
    const reader = (await world.actorFor(world.memberId))!
    const input = { routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
      purpose: 'read' as const, scope: { kind: 'thread' as const, threadId: world.threadId } }
    const read = await admitT3EnvironmentScope(prisma, reader, origin, input)
    assert.deepEqual(read.scope, input.scope)
    assert.equal(read.connectionEpoch, '9007199254740993')
    await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, {
      ...input, scope: { kind: 'environment' },
    }), denied)
    for (const purpose of ['bootstrap', 'command'] as const) {
      await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, { ...input, purpose }), denied)
    }
    await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, {
      ...input, scope: { kind: 'thread', threadId: world.threadId.slice(4) },
    }), denied)
    await assert.rejects(admitT3EnvironmentScope(prisma, owner, origin, {
      ...input, expectedEnvironmentId: world.environmentId.toUpperCase(),
    }), { code: 'T3_ENVIRONMENT_SOURCE_MISMATCH' })
    await assert.rejects(renewT3EnvironmentAdmission(prisma, reader, origin, JSON.parse(JSON.stringify(read))),
      { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    await assert.rejects(renewT3EnvironmentAdmission(prisma, { ...reader, actionContext: {
      ...reader.actionContext, uoaIdentity: { ...reader.actionContext.uoaIdentity!, assuranceCredentialId: randomUUID() },
    } }, origin, read), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    assert.equal((await renewT3EnvironmentAdmission(prisma, reader, origin, read)).environmentId, world.environmentId)
    await assert.rejects(renewT3EnvironmentAdmission(prisma, reader, 'https://other.test', read),
      { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    await assert.rejects(renewT3EnvironmentAdmission(prisma, reader, origin, read, new Date(read.expiresAt)),
      { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    await prisma.executorHostSessionShare.deleteMany({ where: { executorId: world.executorId } })
    await assert.rejects(renewT3EnvironmentAdmission(prisma, reader, origin, read), denied)
    const own = await admitT3EnvironmentScope(prisma, owner, origin, input)
    await prisma.executor.update({ where: { id: world.executorId }, data: { activeConnectionEpoch: { increment: 1 } } })
    await assert.rejects(renewT3EnvironmentAdmission(prisma, owner, origin, own),
      { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    const newer = await admitT3EnvironmentScope(prisma, owner, origin, input)
    await prisma.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
      executorId: world.executorId, physicalRootKey: world.physicalRootKey,
    } }, data: { captureGeneration: 'capture:two' } })
    await assert.rejects(renewT3EnvironmentAdmission(prisma, owner, origin, newer),
      { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    world.allowed.delete(world.holderId)
    await assert.rejects(connectT3Environment(prisma, owner, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), denied, 'bootstrap asks UOA freshly instead of reusing the earlier allowed read')
    await world.revoke(world.holderId)
    await assert.rejects(listT3Environments(prisma, owner, origin), denied)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

test('source conflicts and executor removal remain unavailable without electing a replacement root', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const owner = (await world.actorFor(world.holderId))!
    await prisma.executorT3SourceRoot.create({ data: { executorId: world.executorId, environmentId: world.environmentId,
      physicalRootKey: `different:${randomUUID()}` } })
    assert.equal((await readT3Environment(prisma, owner, origin, world.routeKey)).availability, 'source_conflict')
    await assert.rejects(connectT3Environment(prisma, owner, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), { code: 'T3_ENVIRONMENT_SOURCE_CONFLICT' })
    await prisma.executor.update({ where: { id: world.executorId }, data: { status: 'revoked', removedAt: new Date() } })
    assert.deepEqual(await listT3Environments(prisma, owner, origin), { environments: [] })
    await assert.rejects(readT3Environment(prisma, owner, origin, world.routeKey), denied)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
