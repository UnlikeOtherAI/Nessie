import { checkpointSearchEvidence } from './checkpoint-search-evidence.fixture.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { captureRunAuthorityOrigin } from '@nessie/db'
import test from 'node:test'
import { AuthorizedActionContextSchema, matchesActorAuthorityReference,
  RunAutoContinuationJobPayloadSchema, RUN_AUTO_CONTINUATION_TOPIC } from '@nessie/schemas'
import { startAutoContinuation } from '../src/run/execute/continuation.js'
import { HumanAuthorityDeferredError } from '../src/run/human-authority.js'
import { createContinuationSourceFixture } from './continuation-source.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const denied = (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied'

dbTest('bound continuation publishes only its exact immutable original without membership mirrors', async t => {
  const f = await createContinuationSourceFixture(t)
  const continued = await startAutoContinuation(f.wrap(), f.continuation, f.auth.admission)
  assert(continued)
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: continued } })
  assert(matchesActorAuthorityReference(run.authorizationOrigin, f.actor))
  assert.equal(run.continuationOfRunId, f.run.id)
  const checkpoint = await f.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: f.checkpoint.id } })
  assert.equal(checkpoint.consumedByRunId, continued)
})

dbTest('captured human authority without a verified launch rolls back the continuation', async t => {
  const f = await createContinuationSourceFixture(t, { omitAdmission: true })
  await assert.rejects(startAutoContinuation(f.wrap(), f.continuation, f.auth.admission),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/u)
  await f.unchanged()
})

dbTest('an automatic continuation rolls back a changed receipt and retries the same source once', async t => {
  const f = await createContinuationSourceFixture(t)
  const c = f.continuation
  const change = await checkpointSearchEvidence(f.prisma, { actor: f.actor, userId: f.user.id,
    questionId: c.source.messageId, runId: f.run.id, threadId: f.thread.id, channelId: c.stoppedRun.channelId })
  await change('Changed after the stop')
  assert.equal(await startAutoContinuation(f.wrap(), c, f.auth.admission), null)
  await f.unchanged(0, 1)
  const deferred = await f.prisma.queueJob.findUniqueOrThrow({ where: {
    idempotencyKey: `run:continue:wait:${f.checkpoint.id}:2`,
  } })
  assert.equal(deferred.topic, RUN_AUTO_CONTINUATION_TOPIC)
  const retry = RunAutoContinuationJobPayloadSchema.parse(deferred.payload)
  await change('Open until 18:00')
  const resumed = await startAutoContinuation(f.wrap(), retry, f.auth.admission)
  assert.ok(resumed)
  assert.equal(await startAutoContinuation(f.wrap(), c, f.auth.admission), null)
  const claimed = await f.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: f.checkpoint.id } })
  assert.equal(claimed.consumedByRunId, resumed)
})

dbTest('a machine wake cannot consume a note carrying human investigation evidence', async t => {
  const f = await createContinuationSourceFixture(t, { mode: 'machine' })
  const reader = AuthorizedActionContextSchema.parse({ tenant: f.actor.tenant,
    actor: { actorType: 'user', actorId: f.user.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: f.auth.identity(f.user.id) } })
  await checkpointSearchEvidence(f.prisma, { actor: reader, userId: f.user.id,
    questionId: f.continuation.source.messageId, runId: f.run.id, threadId: f.thread.id,
    channelId: f.continuation.stoppedRun.channelId })
  await assert.rejects(startAutoContinuation(f.wrap(), f.continuation, f.auth.admission), { reason: 'invalid_resume_state' })
  await f.unchanged()
  assert.equal(f.auth.requestCount(), 0)
})

for (const busy of [false, true]) for (const expired of [false, true]) {
  dbTest(`original ${expired ? 'expiry' : 'withdrawal'} between prepare and locks preserves ${busy ? 'busy retry' : 'checkpoint'}`, async t => {
    const f = await createContinuationSourceFixture(t, { busy })
    const original = f.auth.identity(f.user.id)
    const wrapped = f.wrap(async () => {
      await f.prisma.uoaAssuranceCredential.update({ where: { id: original.assuranceCredentialId },
        data: expired ? { expiresAt: new Date(0) } : { revokedAt: new Date() } })
    })
    await assert.rejects(startAutoContinuation(wrapped, f.continuation, f.auth.admission), denied)
    await f.unchanged()
  })
}

dbTest('a healthy successor login cannot replace a stopped run original', async t => {
  const f = await createContinuationSourceFixture(t)
  const original = f.auth.identity(f.user.id)
  await f.auth.issueSuccessor(f.user.id)
  const successor = structuredClone(f.actor)
  successor.actionContext.uoaIdentity = f.auth.identity(f.user.id)
  await f.auth.prepare(successor)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: original.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(startAutoContinuation(f.wrap(), { ...f.continuation,
    source: { ...f.continuation.source, actorContext: successor } }, f.auth.admission), denied)
  await f.unchanged()
})

dbTest('routing changes and a missing legacy original cannot adopt a current valid actor', async t => {
  const f = await createContinuationSourceFixture(t)
  for (const field of ['agentId', 'threadId', 'channelId', 'organizationId'] as const) {
    const changed = structuredClone(f.continuation)
    changed.stoppedRun[field] = randomUUID()
    if (field === 'agentId') changed.source.agentId = changed.stoppedRun.agentId as never
    if (field === 'threadId') changed.source.threadId = changed.stoppedRun.threadId as never
    if (field === 'organizationId') changed.source.actorContext.tenant.organizationId
      = changed.stoppedRun.organizationId as never
    await assert.rejects(startAutoContinuation(f.wrap(), changed, f.auth.admission), denied)
  }
  await f.unchanged()
})

dbTest('a missing legacy original cannot adopt a current valid actor', async t => {
  const legacy = await createContinuationSourceFixture(t, { legacy: true })
  await legacy.auth.prepare(legacy.actor)
  await assert.rejects(startAutoContinuation(legacy.wrap(), legacy.continuation, legacy.auth.admission), denied)
  await legacy.unchanged()
})

dbTest('an upstream outage leaves the same original checkpoint recoverable', async t => {
  const f = await createContinuationSourceFixture(t)
  f.auth.setUnavailable(true)
  await assert.rejects(startAutoContinuation(f.wrap(), f.continuation, f.auth.admission),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  await f.unchanged()
  f.auth.setUnavailable(false)
  assert(await startAutoContinuation(f.wrap(), f.continuation, f.auth.admission))
})

for (const mode of ['configured', 'machine'] as const) {
  dbTest(`${mode} work preserves its original agent purpose without inventing an effective human`, async t => {
    const f = await createContinuationSourceFixture(t, { mode })
    const continued = await startAutoContinuation(f.wrap(), f.continuation, f.auth.admission)
    assert(continued)
    const run = await f.prisma.run.findUniqueOrThrow({ where: { id: continued } })
    assert(matchesActorAuthorityReference(run.authorizationOrigin, f.actor))
    assert.equal(f.actor.actionContext.effectiveUserId, undefined)
    assert.equal(f.actor.actionContext.uoaIdentity, undefined)
    if (mode === 'machine') {
      assert.equal(f.auth.requestCount(), 0)
      assert.equal(f.actor.actionContext.authorizerOrigin, undefined)
      assert.ok(f.controllerDeliveryId)
      const receipt = (runId: string) => f.prisma.independentRunAdmissionReceipt.findUniqueOrThrow({
        where: { runId }, select: { nestedLineage: true, verified: true },
      })
      const original = await receipt(f.run.id)
      assert.equal(original.verified, true)
      const lineage = original.nestedLineage
      assert.ok(lineage && typeof lineage === 'object' && !Array.isArray(lineage))
      assert.equal(lineage.rootDeliveryId, f.controllerDeliveryId)
      assert.equal(lineage.responsibleSubject, f.user.uoaSub)
      assert.deepEqual(await receipt(continued), original)
    }
  })
}

dbTest('a valid original cannot claim another stopped run checkpoint in the same scope', async t => {
  const f = await createContinuationSourceFixture(t)
  const other = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.run.principalUserId, replyPlacement: 'channel', status: 'completed' } })
  await captureRunAuthorityOrigin(f.prisma, other.id, f.actor)
  const checkpoint = await f.prisma.runCheckpoint.create({ data: { organizationId: f.org.id,
    runId: other.id, agentId: f.agent.id, threadId: f.thread.id, reason: 'token_limit', note: 'Other work' } })
  await assert.rejects(startAutoContinuation(f.wrap(), { ...f.continuation, checkpointId: checkpoint.id },
    f.auth.admission), denied)
  await f.unchanged(1)
  assert.equal((await f.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } })).consumedByRunId, null)
})
