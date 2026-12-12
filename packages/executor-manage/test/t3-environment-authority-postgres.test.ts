import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  admitT3EnvironmentScope, connectT3Environment, listT3Environments, readT3Environment,
} from '../src/t3-session/environments/index.js'
import { t3EnvironmentAvailability, t3EnvironmentSelect } from '../src/t3-session/environments/directory.js'
import { leaseTestPrisma } from './lease-fixture.js'
import { seedT3EnvironmentWorld } from './t3-environment-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_ENVIRONMENT_REQUIRES_MIGRATED_ISOLATED_DATABASE')
const origin = 'https://api.nessie.test'
const denied = { code: 'T3_ENVIRONMENT_NOT_FOUND' }

test('directory requires whole-source consent and offline status does not become authorization denial', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const owner = (await world.actorFor(world.holderId))!
    const admin = (await world.actorFor(world.adminId))!
    const reader = (await world.actorFor(world.memberId))!
    const listed = await listT3Environments(prisma, owner, origin)
    assert.deepEqual(listed, { environments: [] })
    assert.deepEqual(await listT3Environments(prisma, admin, origin), { environments: [] })
    assert.deepEqual(await listT3Environments(prisma, reader, origin), { environments: [] })
    await assert.rejects(listT3Environments(prisma, JSON.parse(JSON.stringify(owner)), origin),
      { code: 'T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE' })
    await assert.rejects(readT3Environment(prisma, reader, origin, world.routeKey), denied)
    await assert.rejects(connectT3Environment(prisma, reader, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    await prisma.executor.update({ where: { id: world.executorId }, data: { status: 'offline' } })
    const offline = await prisma.executorT3Environment.findUniqueOrThrow({ where: { routeKey: world.routeKey },
      select: t3EnvironmentSelect })
    assert.equal(offline.environmentId, world.environmentId)
    assert.equal(t3EnvironmentAvailability(offline, new Date()), 'offline')
    await assert.rejects(connectT3Environment(prisma, owner, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    const ambientProject = { ...owner, tenant: { ...owner.tenant, projectId: randomUUID() } }
    assert.equal((await listT3Environments(prisma, ambientProject, origin)).environments.length, 0)
    await assert.rejects(listT3Environments(prisma, {
      ...owner, tenant: { ...owner.tenant, teamId: randomUUID() },
    }, origin), { code: 'T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE' })
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: world.organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: world.teamId } }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

test('pairing and exact-thread sharing cannot replace prospective source-owner consent', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const owner = (await world.actorFor(world.holderId))!
    const reader = (await world.actorFor(world.memberId))!
    const input = { routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
      purpose: 'read' as const, scope: { kind: 'thread' as const, threadId: world.threadId } }
    for (const actor of [owner, reader]) {
      await assert.rejects(admitT3EnvironmentScope(prisma, actor, origin, input),
        { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    }
    await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, {
      ...input, scope: { kind: 'environment' },
    }), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    for (const purpose of ['bootstrap', 'command'] as const) {
      await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, { ...input, purpose }),
        purpose === 'command' ? denied : { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    }
    await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, {
      ...input, scope: { kind: 'thread', threadId: world.threadId.slice(4) },
    }), denied)
    await assert.rejects(admitT3EnvironmentScope(prisma, owner, origin, {
      ...input, expectedEnvironmentId: world.environmentId.toUpperCase(),
    }), { code: 'T3_ENVIRONMENT_SOURCE_MISMATCH' })
    await prisma.executorHostSessionShare.deleteMany({ where: { executorId: world.executorId } })
    await assert.rejects(admitT3EnvironmentScope(prisma, reader, origin, input), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    world.allowed.delete(world.holderId)
    await assert.rejects(connectT3Environment(prisma, owner, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), denied, 'bootstrap asks UOA freshly')
    await world.revoke(world.holderId)
    await assert.rejects(listT3Environments(prisma, owner, origin), denied)
    assert.equal(await prisma.executorT3CredentialFamily.count({ where: { executorId: world.executorId } }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

test('source conflicts and executor removal remain unavailable without electing a replacement root', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  try {
    const owner = (await world.actorFor(world.holderId))!
    await prisma.executorT3SourceRoot.create({ data: { executorId: world.executorId, environmentId: world.environmentId,
      physicalRootKey: `different:${randomUUID()}` } })
    const conflict = await prisma.executorT3Environment.findUniqueOrThrow({ where: { routeKey: world.routeKey },
      select: t3EnvironmentSelect })
    assert.equal(t3EnvironmentAvailability(conflict, new Date()), 'source_conflict')
    await assert.rejects(connectT3Environment(prisma, owner, origin, {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId,
    }), { code: 'T3_ENVIRONMENT_SOURCE_CONFLICT' })
    await prisma.executor.update({ where: { id: world.executorId }, data: { status: 'revoked', removedAt: new Date() } })
    assert.deepEqual(await listT3Environments(prisma, owner, origin), { environments: [] })
    await assert.rejects(readT3Environment(prisma, owner, origin, world.routeKey), denied)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
