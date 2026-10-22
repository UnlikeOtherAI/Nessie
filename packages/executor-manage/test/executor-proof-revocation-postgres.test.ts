import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { revokeCapturedExecutorGrants } from '../../runtime/src/uoa-executor-grant-revocation.js'
import { createRun, launchLocalApps, leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('delayed proof revocation cancels exact commands and preserves another proof on the same machine', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma)
  try {
    const launch = await launchLocalApps(world)
    const base = await prisma.executorBinding.findUniqueOrThrow({ where: { id: launch.bindings[0].bindingId } })
    const leaseBase = await prisma.executorConversationLease.findUniqueOrThrow({ where: { id: launch.lease.id } })
    const proofIds = [randomUUID(), randomUUID()]
    const make = async (proofId: string) => {
      const message = await prisma.message.create({ data: { threadId: world.threadId,
        userId: world.holderId, role: 'user', content: 'Separate authorised launch' } })
      const run = await createRun(world, { triggerMessageId: message.id })
      const authority = captureHumanAuthorityReference(world.contextFor(world.holderId, { uoaIdentity: {
        subject: 'same-person', organizationId: 'same-org', teamId: 'same-team', tokenVersion: 1,
        assuranceCredentialId: proofId,
      } }))
      const lease = await prisma.executorConversationLease.create({ data: {
        organizationId: world.organizationId, executorId: world.executorId, agentId: world.agentId,
        actorUserId: world.holderId, threadId: world.threadId, rootMessageId: message.id,
        launchRunId: run.id, absoluteExpiresAt: leaseBase.absoluteExpiresAt, idleExpiresAt: leaseBase.idleExpiresAt,
        lastUsedAt: new Date(), operationKeys: leaseBase.operationKeys,
      } })
      const session = await prisma.executorSession.create({ data: {
        executorId: world.executorId, runId: run.id, profile: 'workspace_sandbox', status: 'active',
      } })
      const binding = await prisma.executorBinding.create({ data: {
        executorId: world.executorId, runId: run.id, capabilityRevisionId: base.capabilityRevisionId,
        operationKey: 'mcp.call', authorizationRevision: base.authorizationRevision, fence: base.fence,
        candidateHandleDigest: base.candidateHandleDigest, sessionId: session.id, leaseId: lease.id,
        humanAuthority: authority,
      } })
      const job = await prisma.queueJob.create({ data: { topic: 'executor.command', payload: {}, status: 'processing',
        idempotencyKey: `lease-test:${world.executorId}:${randomUUID()}` } })
      const call = await prisma.toolCall.create({ data: { runId: run.id, agentId: world.agentId,
        toolName: 'executor.mcp.call', inputSummary: 'fixture', startedAt: new Date() } })
      const command = await prisma.executorCommand.create({ data: { bindingId: binding.id, queueJobId: job.id,
        toolCallId: call.id, argumentDigest: 'fixture', humanAuthority: authority, state: 'started' } })
      return { authority, binding, command, job, lease, session }
    }
    const old = await make(proofIds[0]), current = await make(proofIds[1])
    await assert.rejects(prisma.executorBinding.update({ where: { id: old.binding.id },
      data: { humanAuthority: current.authority } }), /human authority is immutable/)
    const before = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    const now = new Date()
    await prisma.$transaction(tx => revokeCapturedExecutorGrants(tx, [proofIds[0]], now))
    const oldCommand = await prisma.executorCommand.findUniqueOrThrow({ where: { id: old.command.id } })
    assert.equal(oldCommand.cancelRequestedAt?.getTime(), now.getTime())
    assert.equal(oldCommand.state, 'started', 'the machine can still settle its original receipt')
    const currentCommand = await prisma.executorCommand.findUniqueOrThrow({ where: { id: current.command.id } })
    const oldLease = await prisma.executorConversationLease.findUniqueOrThrow({ where: { id: old.lease.id } })
    const currentLease = await prisma.executorConversationLease.findUniqueOrThrow({ where: { id: current.lease.id } })
    assert.equal(currentCommand.cancelRequestedAt, null)
    assert.equal(oldLease.endedAt?.getTime(), now.getTime())
    assert.equal(currentLease.endedAt, null)
    assert.equal((await prisma.executorSession.findUniqueOrThrow({ where: { id: old.session.id } })).status, 'stopped')
    assert.equal((await prisma.executorSession.findUniqueOrThrow({ where: { id: current.session.id } })).status, 'active')
    assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: old.job.id } })).status, 'processing')
    const after = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    assert.equal(after.activeConnectionEpoch, before.activeConnectionEpoch)
    assert.equal(after.status, before.status)
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})
