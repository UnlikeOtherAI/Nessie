import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { HumanAuthorityDeferredError } from '../src/run/human-authority.js'
import { prepareCompletionFollowupAuthority } from '../src/run/execute/completion-followup-authority.js'
import { createContinuationSourceFixture } from './continuation-source.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const denied = (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied'

dbTest('physical UOA organisation requires its application factory even without human-shaped source fields', async t => {
  const f = await createContinuationSourceFixture(t, { mode: 'machine' })
  await assert.rejects(prepareCompletionFollowupAuthority({ prisma: f.prisma }, f.continuation.source),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  assert.equal(f.auth.requestCount(), 0)
  const prepared = await prepareCompletionFollowupAuthority({ prisma: f.prisma,
    humanAuthorityAdmission: f.auth.admission }, f.continuation.source)
  await prepared.assertCurrent()
  assert.equal(f.auth.requestCount(), 0, 'actual machine purpose does not invent a human proof')
  await f.unchanged()
})

dbTest('serialized completion source is re-admitted by its own app without copied memberships', async t => {
  const f = await createContinuationSourceFixture(t)
  await assert.rejects(prepareCompletionFollowupAuthority({ prisma: f.prisma }, f.continuation.source),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  assert.equal(f.auth.requestCount(), 0, 'missing application factory cannot create a parallel bound admission')
  const prepared = await prepareCompletionFollowupAuthority({ prisma: f.prisma,
    humanAuthorityAdmission: f.auth.admission }, JSON.parse(JSON.stringify(f.continuation.source)))
  const requests = f.auth.requestCount()
  await f.prisma.$transaction(async tx => {
    await prepared.assertCurrent(tx)
    await tx.taskEvent.create({ data: { taskId: f.continuation.source.taskId,
      eventType: 'fixture.followup', payload: {} } })
  })
  assert.equal(f.auth.requestCount(), requests, 'protected consumption performs no HTTP')
  await f.unchanged()
})

for (const expired of [false, true]) {
  dbTest(`completion ${expired ? 'expiry' : 'withdrawal'} after prepare leaves historical completion intact`, async t => {
    const f = await createContinuationSourceFixture(t)
    const prepared = await prepareCompletionFollowupAuthority({ prisma: f.prisma,
      humanAuthorityAdmission: f.auth.admission }, f.continuation.source)
    await f.prisma.uoaAssuranceCredential.update({ where: {
      id: f.auth.identity(f.user.id).assuranceCredentialId,
    }, data: expired ? { expiresAt: new Date(0) } : { revokedAt: new Date() } })
    const requests = f.auth.requestCount()
    await assert.rejects(f.prisma.$transaction(async tx => {
      await prepared.assertCurrent(tx)
      await tx.taskEvent.create({ data: { taskId: f.continuation.source.taskId,
        eventType: 'fixture.forbidden-followup', payload: {} } })
    }), denied)
    assert.equal(f.auth.requestCount(), requests)
    assert.equal(await f.prisma.taskEvent.count({ where: { taskId: f.continuation.source.taskId } }), 0)
    assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'completed')
    await f.unchanged()
  })
}

dbTest('completion rejects a healthy successor and foreign routing before preparing it', async t => {
  const f = await createContinuationSourceFixture(t)
  await f.auth.issueSuccessor(f.user.id)
  const changed = structuredClone(f.continuation.source)
  changed.actorContext.actionContext.uoaIdentity = f.auth.identity(f.user.id)
  const deps = { prisma: f.prisma, humanAuthorityAdmission: f.auth.admission }
  const requests = f.auth.requestCount()
  await assert.rejects(prepareCompletionFollowupAuthority(deps, changed), denied)
  for (const key of ['agentId', 'threadId', 'taskId', 'runId'] as const) {
    await assert.rejects(prepareCompletionFollowupAuthority(deps, {
      ...f.continuation.source, [key]: randomUUID(),
    }), denied)
  }
  assert.equal(f.auth.requestCount(), requests)
  await f.unchanged()
})

dbTest('completion outage retries the same original, while legacy null stays held', async t => {
  const f = await createContinuationSourceFixture(t)
  const deps = { prisma: f.prisma, humanAuthorityAdmission: f.auth.admission }
  f.auth.setUnavailable(true)
  await assert.rejects(prepareCompletionFollowupAuthority(deps, f.continuation.source),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  await f.unchanged()
  f.auth.setUnavailable(false)
  const prepared = await prepareCompletionFollowupAuthority(deps, f.continuation.source)
  await prepared.assertCurrent()
  const legacy = await createContinuationSourceFixture(t, { legacy: true })
  await assert.rejects(prepareCompletionFollowupAuthority({ prisma: legacy.prisma,
    humanAuthorityAdmission: legacy.auth.admission }, legacy.continuation.source), denied)
  await legacy.unchanged()
})
