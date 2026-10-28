import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ToolGroupEvaluationCampaignCreateSchema, ToolGroupEvaluationCampaignPrepareSchema,
  ToolGroupEvaluationCampaignTrialSchema, ToolGroupEvaluationReconcileBodySchema } from '@nessie/schemas'
import { createToolGroupEvaluationCampaign, getToolGroupEvaluationAttempt, getToolGroupEvaluationCampaign,
  listToolGroupEvaluationCampaigns, runToolGroupEvaluationCampaignTrial,
} from '../src/services/tool-group-evaluation-campaigns.js'
import { getToolGroupEvaluationResult, runToolGroupEvaluation } from '../src/services/tool-group-evaluation.js'
import { prepareToolGroupEvaluationCampaign } from '../src/services/tool-group-campaign-funding.js'
import { hasPairedScriptedExposureAuthority } from '../src/services/tool-group-campaign-exposure.js'
import { reconcileToolGroupEvaluation } from '../src/services/tool-group-evaluation-reconciliation.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

type Fixture = ReturnType<typeof evaluationFixture>

const create = async (f: Fixture, lineage: unknown = { kind: 'initial' }) => {
  const campaign = await createToolGroupEvaluationCampaign(f.deps, f.actor, {
    suiteId: 'core-v1', lineage, trialIds: [f.selector().trialId],
    creditBudgetIntent: { limitCredits: '100' },
  })
  assert.equal(hasPairedScriptedExposureAuthority(f.deps), true,
    'A successful setup must retain its paired SCRIPTED inference and budget adapters')
  assert.equal(campaign.funding.state, 'ready', 'Scope fixtures require valid typed funding admission')
  return campaign
}

const refuseSpending = (f: Fixture): void => {
  const unexpected = () => assert.fail('A scope refusal reached expenditure admission or provider construction')
  f.deps.budget = async () => unexpected()
  f.deps.validateModel = async () => unexpected()
  f.deps.prepareCampaignFunding = async () => unexpected()
  f.deps.assertCampaignSpendReady = async () => unexpected()
  f.deps.reconcileUsage = async () => unexpected()
  f.deps.createInference = () => unexpected()
  f.deps.ledgerIdentity = { requestHeaders: async () => unexpected() } as never
  assert.equal(hasPairedScriptedExposureAuthority(f.deps), false,
    'Refusal sentinels must not inherit the positive fixture exposure capability')
}

for (const column of ['organizationId', 'teamId', 'createdByUserId'] as const) {
  test(`campaign and attempt IDs cannot cross ${column} before expenditure admission`, async () => {
    const f = evaluationFixture()
    const campaign = await create(f)
    await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
      { trialId: f.selector().trialId })
    // Represent an otherwise valid campaign/attempt pair belonging to a different scope.
    const foreign = randomUUID()
    f.campaigns[0]![column] = foreign
    f.rows[0]![column] = foreign
    const campaigns = structuredClone(f.campaigns), attempts = structuredClone(f.rows)
    const dispatches = f.calls.length, signatures = f.signed.length
    refuseSpending(f)

    for (const operation of [
      () => getToolGroupEvaluationCampaign(f.deps, f.actor, campaign.campaignId),
      () => getToolGroupEvaluationAttempt(f.deps, f.actor, campaign.campaignId, f.selector().trialId),
      () => runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
        { trialId: f.selector().trialId }),
      () => prepareToolGroupEvaluationCampaign(f.deps, f.actor, campaign.campaignId),
      () => reconcileToolGroupEvaluation(f.deps, f.actor,
        { campaignId: campaign.campaignId, trialId: f.selector().trialId },
        { invocationId: f.persistedInvocations[0]!.invocationId }),
    ]) await assert.rejects(operation(), { code: 'EVALUATION_NOT_FOUND' })

    for (const direction of ['forward', 'backward'] as const) {
      const page = await listToolGroupEvaluationCampaigns(f.deps, f.actor, { limit: 1, direction })
      assert.deepEqual(page.data, [])
      assert.equal(page.meta.total, 0, 'a private campaign must not leak through the history count')
    }

    assert.deepEqual(f.campaigns, campaigns)
    assert.deepEqual(f.rows, attempts)
    assert.equal(f.calls.length, dispatches)
    assert.equal(f.signed.length, signatures)
  })

  test(`foreign ${column} campaign lineage cannot create a campaign or dispatch`, async () => {
    const f = evaluationFixture()
    const campaign = await create(f)
    f.campaigns[0]![column] = randomUUID()
    const before = structuredClone(f.campaigns)
    f.deps.createInference = () => assert.fail('Invalid lineage constructed a provider')
    assert.equal(hasPairedScriptedExposureAuthority(f.deps), false)

    await assert.rejects(create(f, { kind: 'campaign', campaignId: campaign.campaignId }),
      { code: 'EVALUATION_NOT_FOUND' })

    assert.deepEqual(f.campaigns, before)
    assert.deepEqual(f.rows, [])
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.persistedInvocations, [])
  })
}

test('campaign and reconciliation bodies cannot override actors, native origins or credit-policy scope', () => {
  const f = evaluationFixture()
  const createBody = { suiteId: 'core-v1', trialIds: [f.selector().trialId], lineage: { kind: 'initial' },
    creditBudgetIntent: { limitCredits: '100' } }
  const contracts = [
    [ToolGroupEvaluationCampaignCreateSchema, createBody],
    [ToolGroupEvaluationCampaignPrepareSchema, {}],
    [ToolGroupEvaluationCampaignTrialSchema, { trialId: f.selector().trialId }],
    [ToolGroupEvaluationReconcileBodySchema, { invocationId: 'saved-invocation' }],
  ] as const
  for (const [schema, body] of contracts) {
    assert.equal(schema.safeParse(body).success, true)
    for (const override of [
      { actorContext: f.actor }, { actingUserId: randomUUID() }, { effectiveUserId: randomUUID() },
      { ownerSubject: randomUUID() }, { organizationId: randomUUID() }, { teamId: randomUUID() },
      { projectId: randomUUID() }, { runId: randomUUID() }, { budgetRunId: randomUUID() },
      { budgetScope: { scopeType: 'organization', scopeId: randomUUID() } },
      { billingOrigin: {} }, { fundingReceipt: {} }, { policyReceipt: {} },
      { source: 'client-authored-receipt' }, { proof: { resolution: 'settled' } },
      { scriptedCampaignExposureAuthority: { kind: 'SCRIPTED' } },
      { fundingScope: 'SCRIPTED' }, { requiredAtomicFence: 'SCRIPTED' }, { contextHash: 'a'.repeat(64) },
    ]) assert.equal(schema.safeParse({ ...body, ...override }).success, false)
  }
  assert.equal(ToolGroupEvaluationCampaignCreateSchema.safeParse({ ...createBody,
    creditBudgetIntent: { limitCredits: '100', budgetRunId: randomUUID() } }).success, false)
})

test('owned reconciliation exposes only the safe DTO and retains the saved actor and attempt reference', async () => {
  const f = evaluationFixture()
  const campaign = await create(f)
  await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId })
  const attempts = structuredClone(f.rows), origins = structuredClone(f.origins)
  const dispatches = f.calls.length, signatures = f.signed.length
  const invocationId = f.persistedInvocations[0]!.invocationId
  const privateMarker = 'SYNTHETIC_PRIVATE_LEDGER_PROOF'
  const id = randomUUID(), observedAt = new Date(0), evidenceSha256 = 'e'.repeat(64)
  refuseSpending(f)
  let reconciled = 0
  f.deps.reconcileUsage = async (_deps, actor, reference, requestedInvocation) => {
    reconciled++
    assert.equal(actor, f.actor)
    assert.deepEqual(reference, { attemptId: f.rows[0]!.id })
    assert.equal(requestedInvocation, invocationId)
    return { id, evidenceSha256, resolution: 'settled', observedAt, appended: true,
      proof: { privateMarker, providerCost: { amount: '0.008988000000000000', currency: 'USD' } } }
  }

  const result = await reconcileToolGroupEvaluation(f.deps, f.actor,
    { campaignId: campaign.campaignId, trialId: f.selector().trialId }, { invocationId })

  assert.deepEqual(result, { id, evidenceSha256, resolution: 'settled',
    observedAt: observedAt.toISOString(), appended: true })
  assert.equal(reconciled, 1)
  assert.equal(JSON.stringify(result).includes(privateMarker), false)
  assert.equal(JSON.stringify(result).includes('0.008988000000000000'), false)
  assert.deepEqual(f.rows, attempts)
  assert.deepEqual(f.origins, origins)
  assert.equal(f.calls.length, dispatches)
  assert.equal(f.signed.length, signatures)
})

test('a valid bank selector outside the admitted plan cannot enter expenditure admission', async () => {
  const f = evaluationFixture()
  const campaign = await create(f)
  refuseSpending(f)
  const other = f.selector('anthropic/claude-haiku-5.5')
  assert.notEqual(other.trialId, f.selector().trialId)
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: other.trialId }), { code: 'EVALUATION_SELECTOR_INVALID' })
  assert.deepEqual(f.rows, [])
  assert.deepEqual(f.calls, [])
})

for (const state of ['started', 'unknown'] as const) {
  test(`legacy ${state} receipts remain immutable after runtime and expenditure policy changes`, async () => {
    const f = evaluationFixture()
    const legacy: Fixture['legacyRows'][number] = { id: randomUUID(),
      organizationId: f.actor.tenant.organizationId, teamId: f.actor.tenant.teamId!,
      createdByUserId: f.actor.actor.actorId, ...f.selector(), state, sourceRevision: 'original-runtime',
      journal: [{ type: 'historical-boundary', sequence: 0 }], result: { original: 'retained synthetic evidence' },
      failureCode: 'LEGACY_UNSETTLED', meteringStatus: 'unknown', invocationIds: ['original-invocation'],
      usageEventIds: [randomUUID()], startedAt: new Date(0), finishedAt: state === 'unknown' ? new Date(1) : null }
    f.legacyRows.push(legacy)
    const before = structuredClone(legacy)
    f.deps.sourceRevision = 'replacement-runtime'
    refuseSpending(f)

    const receipt = await getToolGroupEvaluationResult(f.deps, f.actor, legacy.trialId)
    assert.deepEqual(await runToolGroupEvaluation(f.deps, f.actor, f.selector()), receipt)
    assert.equal(receipt.state, state === 'started' ? 'running_or_unknown' : 'unknown')
    assert.equal(receipt.sourceRevision, 'original-runtime')
    assert.deepEqual(receipt.invocationIds, before.invocationIds)
    assert.deepEqual(receipt.usageEventIds, before.usageEventIds)
    assert.deepEqual(f.legacyRows, [before])
    assert.deepEqual(f.rows, [])
    assert.deepEqual(f.campaigns, [])
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.signed, [])
  })
}
