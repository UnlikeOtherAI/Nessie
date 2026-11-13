import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { RunExecuteJobPayloadSchema, parseProjectId, parseAgentId } from '@nessie/schemas'
import { getStorage } from '@nessie/runtime'
import { createNativeKnowledgeProvider, ensureCanonicalAgentCore, restoreArchivedAgentCoreDocument } from '@nessie/knowledge'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('an abandoned preclaim core read repairs and resumes once; a nonempty loss fails visibly before inference', async () => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'nessie-core-recovery-'))
  process.env['NESSIE_STORAGE_LOCAL_PATH'] = storageRoot
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({ scenario: parseScenario({ name: 'core-recovery',
    turns: Array.from({ length: 12 }, () => ({ text: 'The request is complete.', latencyMs: 0 })) }) })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { HumanAuthorityDeferredError } = await import('../../src/run/human-authority.js')
  const { fileServiceFor } = await import('../../src/run/file-service.js')
  const { recoverUnstartedCoreRuns } = await import('../../src/run/core-instruction-recovery.js')
  const { sweepPendingThreadMessages } = await import('../../src/run/thread-serialization.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'core-source-recovery')
  const runIds: string[] = []
  const files = fileServiceFor(prisma)
  const storage = getStorage({ provider: 'filesystem', localPath: storageRoot })
  // Simulate lost storage bytes. Ordinary deletion correctly refuses a file
  // retained by a document version and must not be used to inject this fault.
  const loseAttachmentBytes = async (id: string) => {
    const attachment = await prisma.attachment.findFirstOrThrow({
      where: { id, organizationId: scope.organizationId }, select: { storageKey: true },
    })
    await storage.delete(attachment.storageKey)
  }
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (id, org) => (await files.openStream(id, org))?.stream ?? null,
  })
  const attribution = { organizationId: scope.organizationId, actorId: scope.userId,
    actorType: 'user' as const, userId: scope.userId }
  const requests = () => Object.values(server.stats().turnCounts).reduce((sum, count) => sum + count, 0)
  try {
    const core = await ensureCanonicalAgentCore(prisma, provider, files, {
      agentId: scope.agentId, organizationId: scope.organizationId,
      authorId: scope.userId, authorType: 'user', uploaderId: scope.userId, attribution,
    })
    assert.ok(core)
    const empty = core.documents.find(document => document.role === 'working_rules')!
    const emptyVersion = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: empty.versionId } })
    await loseAttachmentBytes(emptyVersion.attachmentId!)
    const pending = await seedRun(prisma, scope, 'Finish the original authorized request.')
    runIds.push(pending.runId)
    // Legacy queues carried the session project beside the conversation's authority.
    pending.payload.actorContext.tenant.projectId = parseProjectId(randomUUID())
    pending.payload.creditBudgetIntent = { limitCredits: '3.25' }
    const oldJob = await prisma.queueJob.create({ data: { topic: 'run.execute', payload: pending.payload,
      status: 'dead', attempt: 3, maxAttempts: 3, errorMessage: 'Markdown attachment bytes not found' } })
    await prisma.agent.update({ where: { id: scope.agentId }, data: { defaultRunCreditCap: '0.25' } })
    await prisma.knowledgePage.update({ where: { id: empty.pageId }, data: { status: 'archived' } })
    const child = await prisma.agent.create({ data: { name: 'Source-borrowing worker',
      organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
      parentAgentId: scope.agentId, ownerUserId: scope.userId } })
    const borrowed = await seedRun(prisma, { ...scope, agentId: child.id }, 'Use the parent’s instructions.')
    runIds.push(borrowed.runId)
    await prisma.queueJob.create({ data: { topic: 'run.execute', payload: borrowed.payload,
      status: 'dead', attempt: 3, maxAttempts: 3, errorMessage: 'Markdown attachment bytes not found' } })
    const heldKeys = [pending.runId, borrowed.runId].map(id => `run-core-source-recovery:${id}`)
    const assertHeld = async (message: string) => assert.equal(await prisma.queueJob.count({
      where: { idempotencyKey: { in: heldKeys } },
    }), 0, message)
    await recoverUnstartedCoreRuns(prisma)
    await assertHeld('an archived parent source holds both fixture requests')
    await prisma.knowledgePage.update({ where: { id: empty.pageId }, data: { status: 'published', deletedAt: new Date() } })
    await recoverUnstartedCoreRuns(prisma)
    await assertHeld('deleted mapped pages consume neither fixture recovery key')
    await prisma.knowledgePage.update({ where: { id: empty.pageId }, data: { deletedAt: null } })
    await prisma.knowledgeSpace.update({ where: { id: empty.spaceId }, data: { deletedAt: new Date() } })
    await recoverUnstartedCoreRuns(prisma)
    await assertHeld('a deleted parent home holds both fixture requests')
    await prisma.knowledgeSpace.update({ where: { id: empty.spaceId }, data: { deletedAt: null } })
    await prisma.knowledgePage.update({ where: { id: empty.pageId }, data: { status: 'archived' } })
    await restoreArchivedAgentCoreDocument(prisma, { agentId: scope.agentId, organizationId: scope.organizationId,
      role: 'working_rules', pageId: empty.pageId, expectedPublishedVersionId: empty.versionId,
      actor: { organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId,
        sourceActor: pending.payload.actorContext } })
    assert.equal((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: empty.pageId } })).publishedVersionId,
      empty.versionId, 'explicit restore preserves the source and leaves byte repair to normal admission')
    await prisma.run.update({ where: { id: borrowed.runId }, data: { status: 'cancelled' } })
    const before = await prisma.run.findUniqueOrThrow({ where: { id: pending.runId } })
    const excluded: string[] = []
    const conditions: Array<{ label: string; data: Prisma.RunUpdateInput; live?: boolean }> = [
      { label: 'already started', data: { startedAt: new Date(), executorToken: randomUUID() } },
      { label: 'stop requested', data: { cancelRequestedAt: new Date(),
        cancelDeadlineAt: new Date(Date.now() + 35_000) } },
      { label: 'already admitted', data: { coreDocumentsAdmittedAt: new Date() } },
      { label: 'already terminal', data: { status: 'failed' } },
      { label: 'live job', data: {}, live: true },
    ]
    for (const condition of conditions) {
      const other = await seedRun(prisma, scope, condition.label)
      runIds.push(other.runId)
      excluded.push(other.runId)
      await prisma.run.update({ where: { id: other.runId }, data: condition.data })
      await prisma.queueJob.create({ data: { topic: 'run.execute', payload: other.payload,
        status: 'dead', attempt: 3, maxAttempts: 3, errorMessage: 'Markdown attachment bytes not found' } })
      if (condition.live) await prisma.queueJob.create({ data: { topic: 'run.execute', payload: other.payload } })
    }
    const mismatched = await seedRun(prisma, scope, 'A mismatched retained agent cannot poison recovery.')
    runIds.push(mismatched.runId)
    excluded.push(mismatched.runId)
    const malformed = structuredClone(mismatched.payload)
    malformed.agentId = parseAgentId(randomUUID())
    await prisma.queueJob.create({ data: { topic: 'run.execute', payload: malformed,
      status: 'dead', attempt: 3, maxAttempts: 3, errorMessage: 'Markdown attachment bytes not found' } })
    await Promise.all([sweepPendingThreadMessages(prisma), sweepPendingThreadMessages(prisma)])
    const recovered = await prisma.queueJob.findMany({ where: {
      idempotencyKey: `run-core-source-recovery:${pending.runId}`,
    } })
    assert.equal(recovered.length, 1)
    for (const id of excluded) assert.equal(await prisma.queueJob.count({ where: {
      idempotencyKey: `run-core-source-recovery:${id}`,
    } }), 0, 'a live, started, admitted, stopping or terminal request cannot be replayed')
    const expected = RunExecuteJobPayloadSchema.parse(oldJob.payload)
    expected.actorContext.tenant.projectId = parseProjectId(scope.projectId)
    assert.deepEqual(recovered[0]!.payload, expected, 'only execution project routing is normalized')
    assert.equal(expected.creditBudgetIntent?.limitCredits, '3.25', 'the original cap survives a tighter agent default')
    assert.deepEqual((await prisma.queueJob.findUniqueOrThrow({ where: { id: oldJob.id } })).payload, oldJob.payload)
    await prisma.agent.update({ where: { id: scope.agentId }, data: { defaultRunCreditCap: null } })
    assert.equal(requests(), 0, 'the sweep never performs research or inference')
    assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: oldJob.id } })).status, 'dead')
    await recoverUnstartedCoreRuns(prisma)
    assert.equal(await prisma.queueJob.count({ where: {
      idempotencyKey: `run-core-source-recovery:${pending.runId}`,
    } }), 1, 'another sweep retains the fixture’s one admitted recovery job')
    await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(recovered[0]!.payload),
      { attempt: 1, maxAttempts: 3 })
    const finished = await prisma.run.findUniqueOrThrow({ where: { id: pending.runId } })
    assert.equal(finished.status, 'completed')
    assert.deepEqual(finished.authorizationOrigin, before.authorizationOrigin)
    assert.ok(requests() > 0)
    const repaired = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: empty.pageId },
      include: { publishedVersion: true } })
    assert.equal(repaired.publishedVersion?.versionNumber, 2)
    assert.equal(repaired.publishedVersion?.sourceContentHash, emptyVersion.sourceContentHash)
    const completedRequests = requests()
    await executeRunJob(pipeline.deps, pending.payload, { attempt: 2, maxAttempts: 3 })
    assert.equal(requests(), completedRequests, 'a completed recovered run is never replayed')

    const racing = await seedRun(prisma, scope, 'A Stop request wins over a recovery already waiting on the row.')
    runIds.push(racing.runId)
    await prisma.queueJob.create({ data: { topic: 'run.execute', payload: racing.payload,
      status: 'dead', attempt: 3, maxAttempts: 3, errorMessage: 'Markdown attachment bytes not found' } })
    let racingRecovery: Promise<number> | undefined
    try {
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM runs WHERE id = ${racing.runId}::uuid FOR NO KEY UPDATE`
        const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        racingRecovery = recoverUnstartedCoreRuns(prisma)
        let blocked = false
        const deadline = Date.now() + 5_000
        while (!blocked && Date.now() < deadline) {
          const [row] = await tx.$queryRaw<Array<{ blocked: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
              WHERE ${holder!.pid}::integer = ANY(pg_blocking_pids(pid))) AS blocked`
          blocked = row!.blocked
          if (!blocked) await pause(20)
        }
        assert.equal(blocked, true, 'the real recovery is waiting for this exact run row lock')
        await tx.run.update({ where: { id: racing.runId }, data: { cancelRequestedAt: new Date(),
          cancelDeadlineAt: new Date(Date.now() + 35_000) } })
      }, { timeout: 15_000 })
    } finally {
      await racingRecovery
    }
    assert.equal(await prisma.queueJob.count({ where: {
      idempotencyKey: `run-core-source-recovery:${racing.runId}`,
    } }), 0, 'the locked recheck observes Stop and admits no fixture replacement job')

    const guarded = await seedRun(prisma, scope, 'Only the original author with current authority may resume this.')
    runIds.push(guarded.runId)
    const guardedOriginal = await prisma.queueJob.create({ data: { topic: 'run.execute', payload: guarded.payload,
      status: 'dead', attempt: 3, maxAttempts: 3, errorMessage: 'Markdown attachment bytes not found' } })
    await recoverUnstartedCoreRuns(prisma)
    const guardedJob = await prisma.queueJob.findUniqueOrThrow({ where: {
      idempotencyKey: `run-core-source-recovery:${guarded.runId}`,
    } })
    assert.deepEqual(guardedJob.payload, guardedOriginal.payload)
    const member = await prisma.organizationMember.findUniqueOrThrow({ where: {
      organizationId_userId: { organizationId: scope.organizationId, userId: scope.userId },
    } })
    await prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: new Date() } })
    try {
      await assert.rejects(executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(guardedJob.payload),
        { attempt: 1, maxAttempts: 3 }),
      error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied')
      const refused = await prisma.run.findUniqueOrThrow({ where: { id: guarded.runId } })
      assert.equal(refused.startedAt, null)
      assert.equal(refused.coreDocumentsAdmittedAt, null)
      assert.equal(requests(), completedRequests, 'historical authority never authorizes a provider call')
    } finally {
      await prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: null } })
    }
    await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(guardedJob.payload),
      { attempt: 2, maxAttempts: 3 })
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: guarded.runId } })).status, 'completed')
    assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: guardedOriginal.id } })).status, 'dead')
    const authorizedRequests = requests()

    const identity = core.documents.find(document => document.role === 'identity')!
    const identityVersion = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: identity.versionId } })
    await loseAttachmentBytes(identityVersion.attachmentId!)
    const failing = await seedRun(prisma, scope, 'This cannot run without its approved instructions.')
    runIds.push(failing.runId)
    await assert.rejects(executeRunJob(pipeline.deps, { ...failing.payload, interactive: true },
      { attempt: 3, maxAttempts: 3 }), /Markdown attachment bytes not found/)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: failing.runId } })).status, 'failed')
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: failing.taskId } })).status, 'failed')
    const notice = await prisma.message.findFirst({ where: { threadId: failing.threadId, role: 'assistant' } })
    assert.ok(notice, 'the person sees a failure instead of an indefinitely pending request')
    assert.equal(requests(), authorizedRequests, 'missing approved instructions cannot reach the model')
  } finally {
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await pipeline.stop()
    await server.close()
    await rm(storageRoot, { recursive: true, force: true })
  }
})
