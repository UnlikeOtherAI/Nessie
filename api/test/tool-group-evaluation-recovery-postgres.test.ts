import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { recordInferenceUsage } from '@nessie/runtime'
import { createToolGroupEvaluationCampaign, getToolGroupEvaluationAttempt,
  runToolGroupEvaluationCampaignTrial } from '../src/services/tool-group-evaluation-campaigns.js'
import { getToolGroupEvaluationResult, runToolGroupEvaluation } from '../src/services/tool-group-evaluation.js'
import { ToolGroupEvaluationError } from '../src/services/tool-group-evaluation-authority.js'
import { recoveryFixture, observedRecoveryClient, overlapBarrier, deferred, within,
  recoveryCreditBudgetIntent, type RecoveryBoundary } from './support/tool-group-evaluation-recovery.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const create = async (f: Awaited<ReturnType<typeof recoveryFixture>>) => {
  const campaign = await createToolGroupEvaluationCampaign(f.deps(f.first), f.actor,
    { suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector.trialId],
      creditBudgetIntent: recoveryCreditBudgetIntent })
  assert.equal(campaign.funding.state, 'ready', 'the paired SCRIPTED fixture must reach the intended recovery boundary')
  return campaign
}
const run = (f: Awaited<ReturnType<typeof recoveryFixture>>, prisma: PrismaClient, campaignId: string) =>
  runToolGroupEvaluationCampaignTrial(f.deps(prisma), f.actor, campaignId, { trialId: f.selector.trialId })

dbTest('SCRIPTED overlapping API instances share one permanent campaign claim and one provider dispatch', async t => {
  const f = await recoveryFixture(t)
  const campaign = await create(f)
  const barrier = overlapBarrier(2), entered = deferred(), release = deferred()
  const left = observedRecoveryClient(f.first, { beforeClaim: barrier.wait })
  const right = observedRecoveryClient(f.second, { beforeClaim: barrier.wait })
  f.control.beforeAnswer = async () => { entered.resolve(); await release.promise }
  const requests = [run(f, left.prisma, campaign.campaignId), run(f, right.prisma, campaign.campaignId)]
  const outcomes = Promise.all(requests)
  // Observe rejection now, while retaining the original promise for the assertions below.
  void outcomes.catch(() => {})
  try {
    await within(entered.promise)
    assert.equal(barrier.arrivals, 2, 'both independent services reached the real INSERT before racing')
    assert.equal((await within(Promise.race(requests))).state, 'running_or_unknown',
      'the losing service returns its held claim while the winning dispatch remains blocked')
    const held = await getToolGroupEvaluationAttempt(f.deps(f.second), f.actor, campaign.campaignId, f.selector.trialId)
    assert.equal(held.state, 'running_or_unknown')
    assert.equal(f.calls.length, 1)
    assert.equal((await run(f, f.second, campaign.campaignId)).attemptId, held.attemptId)
    assert.equal(f.calls.length, 1)
  } finally { release.resolve() }
  const receipts = await outcomes
  assert.equal(receipts[0]!.attemptId, receipts[1]!.attemptId)
  assert.equal(receipts.filter(row => row.state === 'completed').length, 1)
  assert.equal(f.calls.length, 1)
  assert.equal(await f.first.toolGroupEvaluationAttempt.count({ where: { campaignId: campaign.campaignId } }), 1)
  assert.equal(await f.first.tokenLedgerEvent.count({ where: { organizationId: f.scope.organizationId } }), 1)
  const replay = await run(f, f.second, campaign.campaignId)
  assert.equal(replay.state, 'completed')
  assert.deepEqual(replay.invocationIds, [f.invocations[0]!.invocationId])
  assert.ok(replay.journal.some(event => (event as { type: string }).type === 'usage_recorded'))
  assert.ok(!replay.journal.some(event => (event as { type: string }).type === 'usage_settled'))
  const turn = f.fundingContexts.find(context => context.stage === 'turn')!
  assert.equal(turn.campaign.id, campaign.campaignId)
  assert.equal(turn.scope.createdByUserId, f.actor.actor.actorId)
  assert.equal(turn.turn?.requestId, f.calls[0]!.requestId)
  assert.equal(turn.turn?.maxOutputTokens, 2048)
  assert.deepEqual(turn.campaign.creditBudgetIntent, recoveryCreditBudgetIntent)
})

const boundaries: RecoveryBoundary[] = [
  'claim', 'inference_admitted', 'dispatch_started', 'usage_recorded', 'usage_unknown', 'terminal',
]
for (const boundary of boundaries) {
  dbTest(`SCRIPTED lost ${boundary} write acknowledgment survives a fresh API client without redispatch`, async t => {
    const f = await recoveryFixture(t)
    const campaign = await create(f)
    if (boundary === 'usage_unknown') f.control.usage = { inputTokens: 80 }
    const observed = observedRecoveryClient(f.first, { dropAcknowledgment: boundary })
    await run(f, observed.prisma, campaign.campaignId).catch(() => undefined)
    assert.equal(observed.dropped, true, 'the intended committed write was reached')
    const saved = await f.second.toolGroupEvaluationAttempt.findFirstOrThrow({
      where: { campaignId: campaign.campaignId },
    })
    const restarted = new PrismaClient()
    t.after(() => restarted.$disconnect())
    const restartedDeps = f.deps(restarted)
    restartedDeps.sourceRevision = 'b'.repeat(40)
    restartedDeps.ledgerIdentity = null
    restartedDeps.suites = undefined
    restartedDeps.assertCampaignSpendReady = undefined
    restartedDeps.prepareCampaignFunding = undefined
    restartedDeps.scriptedCampaignExposureAuthority = undefined
    restartedDeps.campaignBudgetClient = undefined
    const beforeCalls = f.calls.length
    const read = await runToolGroupEvaluationCampaignTrial(restartedDeps, f.actor, campaign.campaignId,
      { trialId: f.selector.trialId })
    assert.equal(read.attemptId, saved.id)
    const state = boundary === 'terminal' ? 'completed' : boundary === 'claim' ? 'running_or_unknown'
      : boundary === 'usage_unknown' ? 'unknown' : 'failed'
    assert.equal(read.state, state)
    if (state === 'failed') assert.equal(read.failureCode, 'EVALUATION_JOURNAL_UNSETTLED')
    assert.equal(f.calls.length, beforeCalls)
    assert.equal(beforeCalls, ['usage_recorded', 'usage_unknown', 'terminal'].includes(boundary) ? 1 : 0)
    assert.deepEqual(await restarted.toolGroupEvaluationAttempt.findUnique({ where: { id: saved.id } }), saved)
  })
}

dbTest('SCRIPTED response loss preserves uncertainty and cannot be reclaimed by an old timestamp', async t => {
  const f = await recoveryFixture(t)
  const campaign = await create(f)
  f.control.providerResponseLost = true
  const first = await run(f, f.first, campaign.campaignId)
  assert.equal(first.state, 'unknown')
  assert.equal(first.meteringStatus, 'unknown')
  assert.ok(first.journal.some(event => (event as { type: string }).type === 'usage_unknown'))
  assert.equal(f.calls.length, 1)
  // A local fixture date simulates a claim left by a stopped process, without waiting for a clock horizon.
  await f.first.toolGroupEvaluationAttempt.update({ where: { id: first.attemptId }, data: { startedAt: new Date(0) } })
  f.control.providerResponseLost = false
  const saved = await f.second.toolGroupEvaluationAttempt.findUniqueOrThrow({ where: { id: first.attemptId } })
  assert.equal((await run(f, f.second, campaign.campaignId)).attemptId, first.attemptId)
  assert.equal(f.calls.length, 1)
  assert.deepEqual(await f.second.toolGroupEvaluationAttempt.findUnique({ where: { id: first.attemptId } }), saved)
})

dbTest('SCRIPTED lost canonical usage acknowledgment keeps the local row without settling or redispatching', async t => {
  const f = await recoveryFixture(t)
  const campaign = await create(f)
  const deps = f.deps(f.first)
  deps.recordUsage = async (prisma, input) => {
    await recordInferenceUsage(prisma, input)
    throw new Error('Synthetic lost canonical usage acknowledgment')
  }
  const receipt = await runToolGroupEvaluationCampaignTrial(deps, f.actor, campaign.campaignId,
    { trialId: f.selector.trialId })
  assert.equal(receipt.state, 'unknown')
  assert.equal(receipt.meteringStatus, 'unknown')
  assert.ok(receipt.journal.some(event => (event as { type: string }).type === 'usage_unknown'))
  assert.equal(f.calls.length, 1)
  const local = await f.second.tokenLedgerEvent.findUniqueOrThrow({
    where: { inferenceInvocationId: f.invocations[0]!.invocationId },
  })
  assert.equal(local.teamId, f.scope.teamId)
  assert.equal(local.provider, 'alibaba')
  assert.equal(local.runId, campaign.campaignId)
  assert.equal(local.requestId, f.calls[0]!.requestId)
  assert.equal((await run(f, f.second, campaign.campaignId)).attemptId, receipt.attemptId)
  assert.equal(f.calls.length, 1)
  assert.equal(await f.second.tokenLedgerEvent.count({ where: { organizationId: f.scope.organizationId } }), 1)
})

dbTest('SCRIPTED campaign identity cannot bypass refusal at preparation, claim or final dispatch', async t => {
  const f = await recoveryFixture(t)
  const campaign = await create(f)
  const blocked = () => {
    throw new ToolGroupEvaluationError('FIXTURE_CANONICAL_SPEND_UNRESOLVED', 'Unresolved expenditure.', 409)
  }
  f.control.spendReady = async () => blocked()
  f.control.prepareFunding = async () => blocked()
  const refused = await createToolGroupEvaluationCampaign(f.deps(f.second), f.actor, {
    suiteId: 'core-v1', lineage: { kind: 'campaign', campaignId: campaign.campaignId }, trialIds: [f.selector.trialId],
    creditBudgetIntent: recoveryCreditBudgetIntent,
  })
  assert.equal(refused.funding.state, 'unknown')
  assert.equal(refused.funding.failureCode, 'FIXTURE_CANONICAL_SPEND_UNRESOLVED')
  await assert.rejects(run(f, f.second, refused.campaignId), { code: 'EVALUATION_FUNDING_HELD' })
  await assert.rejects(run(f, f.second, campaign.campaignId), { code: 'FIXTURE_CANONICAL_SPEND_UNRESOLVED' })
  assert.equal(await f.second.toolGroupEvaluationAttempt.count({ where: { campaignId: campaign.campaignId } }), 0)
  const admitted = deferred(), resume = deferred()
  const observed = observedRecoveryClient(f.first, { pause: { boundary: 'claim',
    entered: admitted.resolve, release: resume.promise } })
  f.control.spendReady = async () => {}
  const running = run(f, observed.prisma, campaign.campaignId)
  void running.catch(() => {})
  try { await within(admitted.promise); f.control.spendReady = async () => blocked() } finally { resume.resolve() }
  const held = await running
  assert.equal(held.state, 'failed')
  assert.equal(held.failureCode, 'FIXTURE_CANONICAL_SPEND_UNRESOLVED')
  assert.equal(f.calls.length, 0)
  assert.ok(!held.journal.some(event => (event as { type: string }).type === 'dispatch_started'))
})

dbTest('SCRIPTED campaign refusal and readback preserve all 936 legacy selector receipts byte-for-byte', async t => {
  const f = await recoveryFixture(t)
  assert.equal(f.selectors.length, 936)
  await f.first.toolGroupEvaluationTrial.createMany({ data: f.selectors.map((selector, index) => ({
    ...f.scope, ...selector, sourceRevision: 'immutable-legacy-fixture', state: index < 6 ? 'unknown' : 'completed',
    meteringStatus: index < 6 ? 'unknown' : 'recorded', journal: [], result: { fixtureOrdinal: index },
    invocationIds: [`legacy-invocation-${index}`], usageEventIds: [randomUUID()],
  })) })
  const readAll = () => f.second.toolGroupEvaluationTrial.findMany({ where: f.scope, orderBy: { trialId: 'asc' } })
  const before = JSON.stringify(await readAll())
  const deps = f.deps(f.first)
  for (let offset = 0; offset < f.selectors.length; offset += 8) {
    await Promise.all(f.selectors.slice(offset, offset + 8).map(async selector => {
      const receipt = await runToolGroupEvaluation(deps, f.actor, selector)
      assert.equal(receipt.selector.trialId, selector.trialId)
    }))
  }
  await getToolGroupEvaluationResult(f.deps(f.second), f.actor, f.selector.trialId)
  f.control.prepareFunding = async () => {
    throw new ToolGroupEvaluationError('FIXTURE_CANONICAL_SPEND_UNRESOLVED', 'Unresolved legacy expenditure.', 409)
  }
  const refused = await createToolGroupEvaluationCampaign(f.deps(f.second), f.actor, { suiteId: 'core-v1',
    lineage: { kind: 'legacy-bank', bankHash: f.selector.bankHash }, trialIds: [f.selector.trialId],
    creditBudgetIntent: recoveryCreditBudgetIntent })
  assert.equal(refused.funding.state, 'unknown')
  assert.equal(refused.funding.failureCode, 'FIXTURE_CANONICAL_SPEND_UNRESOLVED')
  await assert.rejects(run(f, f.second, refused.campaignId), { code: 'EVALUATION_FUNDING_HELD' })
  assert.equal(JSON.stringify(await readAll()), before)
  assert.equal(f.calls.length, 0)
})

dbTest('missing SCRIPTED exposure authority keeps production admission held before claims and dispatch', async t => {
  const f = await recoveryFixture(t)
  const deps = f.deps(f.first)
  deps.scriptedCampaignExposureAuthority = undefined
  const campaign = await createToolGroupEvaluationCampaign(deps, f.actor, {
    suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector.trialId],
    creditBudgetIntent: recoveryCreditBudgetIntent,
  })
  assert.equal(campaign.funding.state, 'held')
  assert.equal(campaign.funding.failureCode, 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE')
  assert.equal(f.fundingContexts.length, 0, 'native policy hooks alone cannot supply independent exposure authority')
  await assert.rejects(runToolGroupEvaluationCampaignTrial(deps, f.actor, campaign.campaignId,
    { trialId: f.selector.trialId }), { code: 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE' })
  const saved = await f.second.toolGroupEvaluationCampaign.findUniqueOrThrow({ where: { id: campaign.campaignId } })
  assert.equal(saved.fundingState, 'held')
  assert.deepEqual(saved.creditBudgetIntent, recoveryCreditBudgetIntent)
  assert.equal(await f.second.toolGroupEvaluationAttempt.count({ where: { campaignId: campaign.campaignId } }), 0)
  assert.equal(await f.second.tokenLedgerEvent.count({ where: { organizationId: f.scope.organizationId } }), 0)
  assert.equal(f.calls.length, 0)
  assert.equal(f.invocations.length, 0)
})
