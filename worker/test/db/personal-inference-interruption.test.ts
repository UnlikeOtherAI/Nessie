import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { initialGoalBudget, reserveRootInferenceInTransaction, rootInferenceInvocationId } from '@nessie/team-admin'
import { reconcilePersonalInferenceAttemptInterruption } from '../../src/run/execute/personal-inference-attempt.js'
import { controlLocalInferenceAttempt } from '../../../api/src/services/local-inference-attempt-control.js'
import { barrierClient, createRun, holdTransaction, seedLiveness, waitUntilBlockedBy }
  from '../../../packages/db/test/run-liveness-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (t: TestContext) => {
  const prisma = barrierClient(), seed = await seedLiveness(prisma)
  const rootRunId = await createRun(prisma, seed, { status: 'running' })
  const physicalRunId = await createRun(prisma, seed, { status: 'running' })
  await prisma.run.update({ where: { id: rootRunId }, data: { goalBudgetState: initialGoalBudget() } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@personal-race-fixture.test`,
    displayName: 'Local race fixture' } })
  const host = await prisma.localInferenceHost.create({ data: { organizationId: seed.organizationId,
    custodianUserId: user.id, displayLabel: 'Personal race', transport: 'executor', role: 'chatgpt' } })
  const invocationId = randomUUID(), reservationId = rootInferenceInvocationId(physicalRunId, invocationId)
  await prisma.$transaction(tx => reserveRootInferenceInTransaction(tx, {
    rootRunId, invocationId: reservationId, inputTokens: 20,
  }))
  const attempt = await prisma.localInferenceAttempt.create({ data: { runId: physicalRunId, hostId: host.id,
    bindingId: randomUUID(), organizationId: seed.organizationId, invocationId, hostEpoch: 1,
    rootReservationRunId: rootRunId, rootReservationInvocationId: reservationId,
    requestDigest: 'b'.repeat(64), modelDigest: 'a'.repeat(64), runFence: 'physical-claim',
    deadlineAt: new Date(Date.now() + 600_000), leaseExpiresAt: new Date(Date.now() + 300_000), state: 'leased',
    inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
      profileId: randomUUID(), accountGeneration: 1, consentRevision: 1 },
  } })
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { hostId: host.id } })
    await prisma.localInferenceHost.delete({ where: { id: host.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await seed.cleanup(); await prisma.$disconnect()
  })
  const budget = async () => (await prisma.run.findUniqueOrThrow({ where: { id: rootRunId },
    select: { goalBudgetState: true } })).goalBudgetState as ReturnType<typeof initialGoalBudget>
  return { prisma, attempt, rootRunId, budget }
}

dbTest('accept holding the physical run lock wins: interruption retains original unknown liability', async t => {
  const f = await fixture(t)
  const holder = await holdTransaction(f.prisma, async tx => {
    assert.equal(await controlLocalInferenceAttempt({ tx, hostId: f.attempt.hostId, attemptId: f.attempt.id,
      dispatchFence: f.attempt.dispatchFence, stillAuthorized: async () => true }), 'active')
  })
  const interruption = f.prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, f.attempt.id))
  await waitUntilBlockedBy(f.prisma, holder.pid)
  await holder.release()
  assert.equal(await interruption, true)
  assert.equal((await f.budget()).reservations[0]?.state, 'unknown')
  assert.ok((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).acceptedAt)
})

dbTest('interruption closes never-accepted dispatch before releasing unused liability', async t => {
  const f = await fixture(t)
  const holder = await holdTransaction(f.prisma, async tx => {
    assert.equal(await reconcilePersonalInferenceAttemptInterruption(tx, f.attempt.id), false)
  })
  const acceptance = f.prisma.$transaction(tx => controlLocalInferenceAttempt({ tx, hostId: f.attempt.hostId,
    attemptId: f.attempt.id, dispatchFence: f.attempt.dispatchFence, stillAuthorized: async () => true }))
  await waitUntilBlockedBy(f.prisma, holder.pid)
  await holder.release()
  assert.equal(await acceptance, 'cancelled')
  const closed = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(closed.acceptedAt, null)
  assert.equal(closed.state, 'cancelled')
  assert.equal((await f.budget()).reservations[0]?.state, 'unused')
  assert.equal((await f.budget()).reservations[0]?.calls, 0)
})
