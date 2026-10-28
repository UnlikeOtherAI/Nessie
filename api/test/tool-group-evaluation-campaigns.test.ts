import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ToolGroupEvaluationCampaignCreateSchema } from '@nessie/schemas'
import { createToolGroupEvaluationCampaign, getToolGroupEvaluationCampaign, listToolGroupEvaluationCampaigns,
  runToolGroupEvaluationCampaignTrial } from '../src/services/tool-group-evaluation-campaigns.js'
import { runToolGroupEvaluation } from '../src/services/tool-group-evaluation.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

const create = (f: ReturnType<typeof evaluationFixture>, lineage: unknown = { kind: 'initial' }) =>
  createToolGroupEvaluationCampaign(f.deps, f.actor, {
    suiteId: 'core-v1', lineage, trialIds: [f.selector().trialId],
  })

test('campaign input admits only bounded planned IDs and explicit lineage', () => {
  const base = { suiteId: 'core-v1', trialIds: [randomUUID()], lineage: { kind: 'initial' } }
  assert.equal(ToolGroupEvaluationCampaignCreateSchema.safeParse(base).success, true)
  for (const extra of [{ campaignId: randomUUID() }, { sourceRevision: 'caller' }, { messages: [] },
    { model: 'arbitrary' }, { teamId: randomUUID() }, { budget: 1 }, { url: 'https://example.test' }]) {
    assert.equal(ToolGroupEvaluationCampaignCreateSchema.safeParse({ ...base, ...extra }).success, false)
  }
  for (const trialIds of [[], Array.from({ length: 937 }, () => randomUUID()), [base.trialIds[0], base.trialIds[0]]]) {
    assert.equal(ToolGroupEvaluationCampaignCreateSchema.safeParse({ ...base, trialIds }).success, false)
  }
})

test('new campaigns pin code-owned inputs and require lineage after any selected-team history', async () => {
  const f = evaluationFixture()
  const first = await create(f)
  assert.notEqual(first.campaignId, f.selector().trialId)
  assert.equal(first.sourceRevision, f.deps.sourceRevision)
  assert.equal(first.plannedSelectors.length, 1)
  assert.equal(f.calls.length, 0)
  assert.ok(!JSON.stringify(first).includes('fixture-key'))
  await assert.rejects(create(f), { code: 'EVALUATION_LINEAGE_REQUIRED' })
  const next = await create(f, { kind: 'campaign', campaignId: first.campaignId })
  assert.notEqual(first.campaignId, next.campaignId)
  await assert.rejects(create(f, { kind: 'campaign', campaignId: randomUUID() }), { code: 'EVALUATION_NOT_FOUND' })
  const other = structuredClone(f.actor)
  other.actor.actorId = randomUUID()
  other.actionContext.effectiveUserId = other.actor.actorId
  await assert.rejects(getToolGroupEvaluationCampaign(f.deps, other, first.campaignId), { code: 'EVALUATION_NOT_FOUND' })
})

test('missing or refusing expenditure admission cannot create new exposure', async () => {
  for (const hook of [undefined, async () => { throw new Error('Unresolved prior expenditure') }]) {
    const f = evaluationFixture()
    f.deps.assertCampaignSpendReady = hook
    await assert.rejects(create(f))
    assert.equal(f.campaigns.length, 0)
    assert.equal(f.rows.length, 0)
    assert.equal(f.calls.length, 0)
  }
  const f = evaluationFixture()
  const campaign = await create(f)
  f.deps.assertCampaignSpendReady = undefined
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId }), { code: 'EVALUATION_SPEND_READINESS_UNAVAILABLE' })
  assert.equal(f.rows.length, 0)
})

test('unavailable trusted source revision refuses paid readiness even when the spend hook would allow', async () => {
  for (const revision of [undefined, null, 'main', 'short', 'A'.repeat(40)]) {
    const f = evaluationFixture()
    let readinessCalls = 0
    f.deps.sourceRevision = revision
    f.deps.assertCampaignSpendReady = async () => { readinessCalls += 1 }
    await assert.rejects(create(f), { code: 'EVALUATION_SOURCE_REVISION_UNAVAILABLE' })
    assert.equal(readinessCalls, 0)
    assert.equal(f.campaigns.length, 0)
    assert.equal(f.rows.length, 0)
    assert.equal(f.calls.length, 0)
  }
  const f = evaluationFixture()
  const campaign = await create(f)
  f.campaigns[0]!.sourceRevision = null
  f.deps.sourceRevision = null
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId }), { code: 'EVALUATION_SOURCE_REVISION_UNAVAILABLE' })
  assert.equal(f.rows.length, 0)
  assert.equal(f.calls.length, 0)
})

test('campaign claims are permanent after response loss and source drift; readback needs no new spend admission', async () => {
  const f = evaluationFixture()
  const campaign = await create(f)
  const first = await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId })
  f.deps.sourceRevision = 'another-trusted-revision'
  f.deps.suites = undefined
  f.deps.assertCampaignSpendReady = undefined
  f.deps.ledgerIdentity = null
  assert.deepEqual(await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId }), first)
  assert.equal(f.calls.length, 1)
  assert.deepEqual(first.journal.map(event => (event as { type: string }).type), [
    'inference_started', 'inference_attempted', 'inference_admitted', 'dispatch_started', 'usage_recorded', 'inference_finished',
  ])
  assert.equal(f.usage[0]!.requestId, f.calls[0]!.requestId)
})

test('legacy paid creation is retired while claimed records remain private immutable readback', async () => {
  const f = evaluationFixture()
  await assert.rejects(runToolGroupEvaluation(f.deps, f.actor, f.selector()), { code: 'CAMPAIGN_REQUIRED' })
  const legacy = { id: randomUUID(), organizationId: f.actor.tenant.organizationId, teamId: f.actor.tenant.teamId!,
    createdByUserId: f.actor.actor.actorId, ...f.selector(), state: 'unknown', sourceRevision: null,
    journal: [], result: null, failureCode: 'LEGACY_UNSETTLED', meteringStatus: 'unknown',
    invocationIds: ['legacy-invocation'], usageEventIds: [randomUUID()], startedAt: new Date(), finishedAt: null }
  f.legacyRows.push(legacy)
  const before = structuredClone(legacy)
  f.deps.ledgerIdentity = null
  const receipt = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(receipt.state, 'unknown')
  assert.deepEqual(f.legacyRows[0], before)
  assert.equal(f.calls.length, 0)
})


test('synthetic protocol captures retain exact fragments under the server-owned attempt/request journal', async () => {
  const f = evaluationFixture()
  const campaign = await create(f)
  f.protocolEvents([
    { type: 'tool_fragment', sequence: 0, index: 0, idPresent: true, toolName: 'fixture_read',
      argumentsPresent: true, argumentBytes: 2, argumentFragment: '{}', omitted: false },
    { type: 'terminal', sequence: 1, transport: 'stream', done: true, usage: { inputTokens: 80, outputTokens: 3 },
      outcome: 'complete', captureComplete: true, omittedEvents: 0 },
  ])
  const result = await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId })
  const captures = result.journal.filter(row => (row as { type: string }).type === 'provider_protocol_capture')
  assert.equal(captures.length, 2)
  for (const capture of captures as Array<{ executionId: string; requestId: string; trialId: string }>) {
    assert.equal(capture.executionId, result.attemptId)
    assert.equal(capture.requestId, f.calls[0]!.requestId)
    assert.equal(capture.trialId, f.selector().trialId)
  }
  assert.equal((result.result as { providerProtocolCapture: { status: string } }).providerProtocolCapture.status, 'complete')
  assert.equal(f.calls[0]!.providerProtocolCapture!.bankSha256, campaign.bankHash)
  assert.ok(!JSON.stringify(result).includes('onEvent'))
})


test('campaign recovery pages only the creator selected-team history without paid admission', async () => {
  const f = evaluationFixture()
  const first = await create(f)
  await create(f, { kind: 'campaign', campaignId: first.campaignId })
  await create(f, { kind: 'campaign', campaignId: first.campaignId })
  f.campaigns.forEach((row, index) => { row.createdAt = new Date(Date.UTC(2026, 9, 28, 12, index)) })
  f.campaigns.push({ ...f.campaigns[0]!, id: randomUUID(), createdByUserId: randomUUID() })
  f.campaigns.push({ ...f.campaigns[0]!, id: randomUUID(), teamId: randomUUID() })
  f.campaigns.push({ ...f.campaigns[0]!, id: randomUUID(), organizationId: randomUUID() })
  f.deps.suites = undefined
  f.deps.ledgerIdentity = null
  f.deps.assertCampaignSpendReady = undefined
  f.deps.budget = async () => { throw new Error('Readback must not ask for paid admission') }
  const newest = await listToolGroupEvaluationCampaigns(f.deps, f.actor, { limit: 1 })
  assert.equal(newest.meta.total, 3)
  assert.equal(newest.data[0]!.campaignId, f.campaigns[2]!.id)
  assert.equal(newest.data[0]!.plannedTrialCount, 1)
  assert.ok(!('plannedSelectors' in newest.data[0]!))
  assert.ok(!('manifest' in newest.data[0]!))
  const next = await listToolGroupEvaluationCampaigns(f.deps, f.actor, { limit: 1, cursor: newest.meta.nextCursor! })
  assert.equal(next.data[0]!.campaignId, f.campaigns[1]!.id)
  const previous = await listToolGroupEvaluationCampaigns(f.deps, f.actor,
    { limit: 1, cursor: next.meta.prevCursor!, direction: 'backward' })
  assert.equal(previous.data[0]!.campaignId, newest.data[0]!.campaignId)
  for (const query of [{ limit: 101 }, { cursor: 'invalid' }, { teamId: randomUUID() }]) {
    await assert.rejects(listToolGroupEvaluationCampaigns(f.deps, f.actor, query))
  }
  assert.equal(f.calls.length, 0)
})


test('a second administrator can admit their own initial history without reading the first creator parent', async () => {
  const f = evaluationFixture()
  const first = await create(f)
  const other = structuredClone(f.actor)
  other.actor.actorId = randomUUID()
  other.actionContext.effectiveUserId = other.actor.actorId
  other.actionContext.uoaIdentity!.subject = randomUUID()
  const second = await createToolGroupEvaluationCampaign(f.deps, other, {
    suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector().trialId],
  })
  assert.notEqual(first.campaignId, second.campaignId)
  await assert.rejects(createToolGroupEvaluationCampaign(f.deps, other, {
    suiteId: 'core-v1', lineage: { kind: 'campaign', campaignId: first.campaignId }, trialIds: [f.selector().trialId],
  }), { code: 'EVALUATION_NOT_FOUND' })
  assert.equal(f.calls.length, 0)
})
