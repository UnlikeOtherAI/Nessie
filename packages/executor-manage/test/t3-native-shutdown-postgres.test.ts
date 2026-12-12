import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { nativeExecutionStorageFixture } from './native-execution-storage-fixture.js'
import { consumeT3ShutdownTargets } from '../src/t3-session/authorization/native-shutdown-evidence.js'
import { admitT3EnvironmentScope } from '../src/t3-session/authorization/admission.js'
import { retainedImportSessionAccessWhere } from '../src/t3-session/ownership/import-session-access.js'
import type { T3NativeExecutionContext } from '../src/t3-session/authorization/native-execution-context.js'

if (!process.env.DATABASE_URL) throw Error('T3_SHUTDOWN_REQUIRES_MIGRATED_ISOLATED_DATABASE')
const id = () => randomBytes(32).toString('hex')
test('whole shutdown storage is immutable, graph-unique and cannot renew after expiry or races', async () => {
  const { prisma, world, issuer, createdAt, createGraph } = await nativeExecutionStorageFixture()
  try {
    const graph = await createGraph(), another = await createGraph()
    const observedAt = new Date(createdAt.getTime() - 10000)
    const record = (graphId = graph.id) => ({ id: id(), graphId, preparationReceipt: { storageFixture: true },
      preparationReceiptDigest: `sha256:${id()}`, payload: 'synthetic-not-an-admission', selectionAt: observedAt, observedAt,
      expiresAt: new Date(observedAt.getTime() + 5000) })
    const original = await prisma.executorT3ShutdownPreparation.create({ data: record() })
    await assert.rejects(prisma.executorT3ShutdownPreparation.create({ data: record() }))
    for (const data of [{ id: id() }, { graphId: another.id }, { preparationReceipt: { replacement: true } },
      { preparationReceiptDigest: `sha256:${id()}` }, { payload: 'replacement' },
      { observedAt: new Date() }, { selectionAt: new Date() }, { expiresAt: new Date() }, { createdAt: new Date(0) }]) {
      await assert.rejects(prisma.executorT3ShutdownPreparation.update({ where: { id: original.id }, data }))
    }
    await assert.rejects(prisma.executorT3ShutdownPreparation.delete({ where: { id: original.id } }))
    const raced = await Promise.all([1, 2].map(() => prisma.executorT3ShutdownPreparation.createMany({
      data: [record(another.id)], skipDuplicates: true,
    })))
    assert.equal(raced.reduce((total, result) => total + result.count, 0), 1)
    const third = await createGraph()
    for (const data of [{ ...record(third.id), id: 'invalid' }, { ...record(id()) },
      { ...record(third.id), preparationReceiptDigest: 'invalid' },
      { ...record(third.id), expiresAt: observedAt },
      { ...record(third.id), selectionAt: new Date(observedAt.getTime() + 1) },
      { ...record(third.id), expiresAt: new Date(observedAt.getTime() + 5001) }]) {
      await assert.rejects(prisma.executorT3ShutdownPreparation.create({ data }))
    }
    assert.equal((await prisma.executorT3ShutdownPreparation.findUniqueOrThrow({ where: { id: original.id } }))
      .payload, original.payload)
    await prisma.executorT3ExecutionIssuer.delete({ where: { id: issuer.id } })
    assert.equal(await prisma.executorT3ShutdownPreparation.count({ where: {
      graphId: { in: [graph.id, another.id] },
    } }), 0)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

test('whole-copy shutdown maintenance includes indexed tombstones without granting transcript reads', async () => {
  const { prisma, world } = await nativeExecutionStorageFixture()
  try {
    const actor = (await world.actorFor(world.holderId))!
    const identity = actor.actionContext.uoaIdentity!, humanAuthority = captureHumanAuthorityReference(actor)
    // The shared world deliberately retains its pre-SSO assignments. Model a
    // fresh subject-bound product assignment, rather than reviving that grant.
    await prisma.executorPrivateAssignment.deleteMany({ where: {
      executorId: world.executorId, userId: world.holderId,
    } })
    await prisma.executorPrivateAssignment.create({ data: {
      executorId: world.executorId, principalKind: 'user', role: 'admin',
      userId: world.holderId, userUoaSubject: identity.subject,
    } })
    const now = new Date(), expiresAt = new Date(now.getTime() + 30000)
    const executor = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    const source = { executorId: world.executorId, environmentId: world.environmentId,
      physicalRootKey: world.physicalRootKey, admittedRootKey: 'synthetic-held-root',
      databaseIdentity: 'synthetic-database', environmentIdentity: 'synthetic-environment' }
    await prisma.executorT3SourceRootAlias.create({ data: {
      executorId: source.executorId, physicalRootKey: source.physicalRootKey, admittedRootKey: source.admittedRootKey,
    } })
    // Synthetic local approvals exercise product policy only; they do not prove
    // installed native consent, graph admission or a positive mutation grant.
    const issuer = await prisma.executorT3ImportIssuer.create({ data: { ...source,
      id: randomUUID(), requestId: randomUUID(), organizationId: world.organizationId,
      teamId: world.teamId, userId: world.holderId, subject: identity.subject,
      externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      executorRevision: executor.authorizationRevision, keyId: id(), publicKey: 'synthetic-public-key',
      challenge: {}, challengeDigest: id(), localProofDigest: id(), approvedAt: now, expiresAt,
    } })
    const grant = await prisma.executorT3ImportGrant.create({ data: { ...source,
      id: randomUUID(), requestId: randomUUID(), issuerEnrollmentId: issuer.id,
      organizationId: world.organizationId, teamId: world.teamId, userId: world.holderId,
      subject: identity.subject, externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      executorRevision: executor.authorizationRevision, connectionEpoch: executor.activeConnectionEpoch,
      generation: randomUUID(), captureGeneration: 'capture:one', selection: { kind: 'whole_source' },
      challenge: {}, challengeDigest: id(), humanAuthority, challengeExpiresAt: expiresAt, expiresAt, createdAt: now,
      sourceOwnerGeneration: 'synthetic-owner', localApprovalId: randomUUID(), localReceiptDigest: id(),
      localConsumptionId: randomUUID(), consumedAt: now,
    } })
    await prisma.executorT3ImportReadLease.create({ data: {
      id: randomUUID(), grantId: grant.id, tokenDigest: id(), purpose: 'capture', threadIds: [], projectIds: [],
      humanAuthority, connectionEpoch: executor.activeConnectionEpoch, localCheckedAt: now, createdAt: now, expiresAt,
    } })
    const targets = []
    for (const sourceState of ['active', 'deleted']) {
      const sessionId = randomUUID(), threadId = `synthetic:${sourceState}:${randomUUID()}`
      const projectId = `project:${randomUUID()}`
      await prisma.executorHostSession.create({ data: {
        executorId: world.executorId, sessionId, importGrantId: grant.id, ownerKey: `sha256:${id()}`,
        title: 'Synthetic shutdown policy', agent: 'codex', root: 'fixture', status: 'idle',
        reportedAt: now, requestedUntil: new Date(0),
      } })
      await prisma.executorT3SessionSource.create({ data: {
        executorId: world.executorId, environmentId: world.environmentId, sessionId, threadId,
        projectRef: projectId, physicalRootKey: source.physicalRootKey, captureGeneration: 'capture:one',
        sourceKind: 't3_v2', sourceStorageKey: randomUUID(), sourceSchemaVersion: 2, sourceState,
      } })
      targets.push({ threadId, projectId, inputDigest: 'sha256:' + id() })
    }
    const admission = await admitT3EnvironmentScope(prisma, actor, 'https://nessie.test', {
      routeKey: world.routeKey, expectedEnvironmentId: world.environmentId, purpose: 'command',
      scope: { kind: 'environment' },
    })
    // Only the internal target policy is exercised with this partial context.
    // The public consumer separately requires its sealed original operation.
    const context = { source: { actor, admissions: [admission] },
      request: { executorId: world.executorId, environmentId: world.environmentId },
      binding: { sourceRootKey: world.physicalRootKey, sourceGeneration: 'capture:one' },
    } as unknown as T3NativeExecutionContext
    const evidence = (selected = targets) => ({
      observed: { observation: { targets: selected } },
    } as Parameters<typeof consumeT3ShutdownTargets>[2])
    const consume = (selected = targets, original = context) => prisma.$transaction(tx =>
      consumeT3ShutdownTargets(tx, original, evidence(selected)))
    const readable = async () => prisma.executorHostSession.findMany({ where: {
      AND: [await retainedImportSessionAccessWhere(prisma, actor, grant.id)],
      t3Source: { is: { threadId: { in: targets.map(target => target.threadId) } } },
    }, select: { t3Source: { select: { threadId: true } } } })
    assert.deepEqual((await readable()).map(row => row.t3Source!.threadId), [targets[0]!.threadId])
    assert.ok(await consume() > Date.now())
    assert.deepEqual((await readable()).map(row => row.t3Source!.threadId), [targets[0]!.threadId])
    await assert.rejects(consume([...targets, { ...targets[0]!, threadId: 'unknown:index' }]))
    await assert.rejects(consume([{ ...targets[0]!, projectId: 'wrong:project' }]))
    await prisma.executorT3SessionSource.update({ where: { executorId_environmentId_threadId: {
      executorId: world.executorId, environmentId: world.environmentId, threadId: world.threadId,
    } }, data: { projectRef: 'synthetic:unimported', sourceState: 'active' } })
    await assert.rejects(consume([{ ...targets[0]!, threadId: world.threadId, projectId: 'synthetic:unimported' }]))
    await assert.rejects(consume(targets, { ...context, source: { ...context.source,
      actor: (await world.actorFor(world.adminId))!,
    } }))
    await assert.rejects(consume(targets, { ...context, source: { ...context.source,
      admissions: [{ ...admission, scope: { kind: 'thread', threadId: targets[0]!.threadId } }],
    } }))
    await assert.rejects(consume(targets, { ...context, binding: { ...context.binding,
      sourceGeneration: 'replacement:capture',
    } }))
    await prisma.executorT3ImportGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
    await assert.rejects(consume())
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
