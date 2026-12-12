import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { isCreditsExhaustedError, ProviderHttpError } from '@nessie/runtime'
import { billingCreditBudgetV1ConformanceFixture, type BillingCreditBudgetV1 } from '@unlikeotherai/billing-statement-protocol'
import { createToolGroupEvaluationCampaign, getToolGroupEvaluationCampaign, runToolGroupEvaluationCampaignTrial } from '../src/services/tool-group-evaluation-campaigns.js'
import { prepareToolGroupEvaluationCampaign } from '../src/services/tool-group-campaign-funding.js'
import { parseBillingCreditBudgetsV1 } from '../src/services/uoa-billing-protocol.js'
import { evaluationFixture, fixtureCampaignPolicyReceipt, fixtureScriptedCampaignExposureAuthority } from './tool-group-evaluation-fixture.js'

const setup = (options: { lostAck?: boolean; conflicting?: boolean; race?: boolean } = {}) => {
  const f = evaluationFixture()
  f.deps.prepareCampaignFunding = undefined
  f.deps.assertCampaignSpendReady = undefined
  const policies = new Map<string, BillingCreditBudgetV1>()
  const calls: string[] = []
  let lostAck = options.lostAck ?? false
  let latestScope = ''
  const policy = (scopeId: string, limit = '100') => ({
    ...billingCreditBudgetV1ConformanceFixture.budgets[0]!, policy_id: `cbp_${scopeId}`, version: 1,
    scope_type: 'run' as const, scope_id: scopeId, period: 'per_run' as const, mode: 'enforce' as const,
    limit_credits: limit, block_humans_when_over: true, degrade_model: null, degrade_provider: null,
    spent_credits: '0', held_credits: '0', evidence_complete: true, remaining_credits: limit, percent_used: 0,
  })
  const canonicalResponse = () => ({ ...billingCreditBudgetV1ConformanceFixture, product: 'nessie',
    organization_id: f.actor.actionContext.uoaIdentity!.organizationId,
    team_id: f.actor.actionContext.uoaIdentity!.teamId, budgets: [...policies.values()] })
  f.deps.campaignBudgetClient = {
    register: async (identity, scope) => {
      calls.push(`register:${scope.scope_id}`)
      latestScope = scope.scope_id
      assert.equal(scope.owner_sub, identity.subject)
      assert.equal(scope.organization_id, f.actor.actionContext.uoaIdentity!.organizationId)
      assert.equal(scope.team_id, f.actor.actionContext.uoaIdentity!.teamId)
      assert.equal(scope.created_at, f.origins.find(row => row.runId === scope.scope_id)!.admittedAt.toISOString())
      if (options.conflicting && !policies.has(scope.scope_id)) policies.set(scope.scope_id, policy(scope.scope_id, '101'))
    },
    list: async () => {
      calls.push('get')
      return canonicalResponse()
    },
    put: async (_identity, body) => {
      calls.push('put')
      assert.equal(body.expected_version, null, 'policy creation must be atomic create-if-absent')
      assert.equal(body.scope_id, latestScope)
      if (options.race) {
        policies.set(String(body.scope_id), policy(String(body.scope_id), '101'))
        throw new Error('Canonical BUDGET_VERSION_CONFLICT')
      }
      assert.equal(policies.has(String(body.scope_id)), false, 'an existing policy must never be overwritten')
      policies.set(String(body.scope_id), policy(String(body.scope_id), String(body.limit_credits)))
      if (lostAck) { lostAck = false; throw new Error('Synthetic lost policy acknowledgement') }
      return {}
    },
  }
  f.deps.scriptedCampaignExposureAuthority = fixtureScriptedCampaignExposureAuthority(
    f.deps.createInference!, f.deps.campaignBudgetClient!)
  const create = (lineage: unknown = { kind: 'initial' }) => createToolGroupEvaluationCampaign(f.deps, f.actor, {
    suiteId: 'core-v1', trialIds: [f.selector().trialId], lineage, creditBudgetIntent: { limitCredits: '100' },
  })
  return { ...f, create, calls, policies, canonicalResponse }
}

test('SCRIPTED finite preparation binds the real campaign UUID/birth and confirms exact canonical policy before inference', async () => {
  const f = setup()
  f.actor.tenant.projectId = randomUUID() as never
  const campaign = await f.create()
  assert.equal(campaign.funding.state, 'ready')
  assert.equal(f.origins.length, 1)
  assert.equal(f.origins[0]!.runId, campaign.campaignId)
  assert.equal(f.origins[0]!.projectId, null)
  assert.equal(f.origins[0]!.admittedAt.toISOString(), campaign.createdAt)
  assert.deepEqual(f.calls, ['get', `register:${campaign.campaignId}`, 'get', 'put', 'get'])
  assert.equal(f.rows.length, 0)
  assert.equal(f.calls.filter(row => row === 'put').length, 1)
  const result = await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId })
  assert.equal(result.state, 'completed')
  assert.equal(f.usage[0]!.runId, campaign.campaignId)
  assert.equal(f.usage[0]!.projectId, null)
  assert.equal(f.usage[0]!.requestId, f.persistedInvocations[0]!.requestId)
  const admitted = result.journal.find(row => (row as { type: string }).type === 'inference_admitted') as {
    fundingPolicy: { runId: string; policyId: string }
  }
  assert.equal(admitted.fundingPolicy.runId, campaign.campaignId)
  assert.equal(admitted.fundingPolicy.policyId, campaign.funding.policyId)
})

test('SCRIPTED lost policy acknowledgement recovers the same campaign and intent without another policy write', async () => {
  const f = setup({ lostAck: true })
  const held = await f.create()
  assert.equal(held.funding.state, 'unknown')
  assert.equal(f.campaigns.length, 1)
  assert.equal(f.origins.length, 1)
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, held.campaignId,
    { trialId: f.selector().trialId }), { code: 'EVALUATION_FUNDING_HELD' })
  const ready = await prepareToolGroupEvaluationCampaign(f.deps, f.actor, held.campaignId)
  assert.equal(ready.funding.state, 'ready')
  assert.equal(ready.campaignId, held.campaignId)
  assert.equal(ready.createdAt, held.createdAt)
  assert.deepEqual(ready.creditBudgetIntent, held.creditBudgetIntent)
  assert.equal(f.calls.filter(row => row === 'put').length, 1)
  assert.equal(f.rows.length, 0)
})

for (const conflicting of [true, false]) {
  test(`a ${conflicting ? 'preexisting' : 'concurrently created'} differing policy is never overwritten`, async () => {
    const f = setup({ conflicting, race: !conflicting })
    const held = await f.create()
    assert.equal(held.funding.state, 'held')
    assert.equal(f.policies.get(held.campaignId)!.limit_credits, '101')
    const again = await prepareToolGroupEvaluationCampaign(f.deps, f.actor, held.campaignId)
    assert.equal(again.funding.state, 'held')
    assert.equal(again.funding.failureCode, 'EVALUATION_FUNDING_POLICY_CONFLICT')
    assert.equal(f.calls.filter(row => row === 'put').length, conflicting ? 0 : 1)
    assert.equal(f.rows.length, 0)
  })
}

test('a spent or unconfirmed organisation credit cap never refuses a fresh attempt', async () => {
  for (const unknown of [true, false]) {
    const f = setup()
    const campaign = await f.create()
    const policy = f.policies.get(campaign.campaignId)!
    f.policies.set('organization-policy', { ...policy, policy_id: 'cbp_organization',
      scope_type: 'organization', scope_id: f.actor.actionContext.uoaIdentity!.organizationId,
      period: 'monthly', spent_credits: unknown ? '0' : '100', evidence_complete: !unknown,
      remaining_credits: unknown ? null : '0', percent_used: unknown ? null : 100 })
    assert.notEqual(parseBillingCreditBudgetsV1(f.canonicalResponse()), null,
      'SCRIPTED unknown/exhausted policy data must satisfy the installed canonical response schema')
    const result = await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
      { trialId: f.selector().trialId })
    assert.equal(result.state, 'completed', unknown ? 'unconfirmed spend' : 'spent cap')
    assert.equal(f.usage[0]!.runId, campaign.campaignId)
  }
})

test('an organisation with no paid credits is still refused while its spent cap is only advice', async () => {
  const f = setup()
  const campaign = await f.create()
  const policy = f.policies.get(campaign.campaignId)!
  f.policies.set('organization-policy', { ...policy, policy_id: 'cbp_organization',
    scope_type: 'organization', scope_id: f.actor.actionContext.uoaIdentity!.organizationId,
    period: 'monthly', spent_credits: '100', remaining_credits: '0', percent_used: 100 })
  Object.assign(f.deps.ledgerIdentity!, { requestHeaders: async () => {
    throw new ProviderHttpError('No prepaid credits remain', { statusCode: 402, creditRefusal: 'ledger' })
  } })
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId }), (error: unknown) => isCreditsExhaustedError(error))
  assert.equal(f.rows.length, 0)
  assert.equal(f.usage.length, 0)
})

test('SCRIPTED funding preserves the captured root cap and refuses an unrepresentable intermediate parent', async () => {
  const f = setup()
  const original = await f.create()
  const child = await f.create({ kind: 'campaign', campaignId: original.campaignId })
  assert.equal(child.funding.state, 'ready')
  assert.equal(f.origins.find(row => row.runId === child.campaignId)!.budgetRunId, original.campaignId)
  await assert.rejects(f.create({ kind: 'campaign', campaignId: child.campaignId }),
    { code: 'EVALUATION_FUNDING_ANCESTRY_UNSUPPORTED' })
  const rootPolicy = f.policies.get(original.campaignId)!
  f.policies.set(original.campaignId, { ...rootPolicy, version: rootPolicy.version + 1 })
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, child.campaignId,
    { trialId: f.selector().trialId }), { code: 'EVALUATION_FUNDING_ROOT_CHANGED' })
  assert.equal(f.rows.length, 0)
})

test('late failed preparation cannot replace a newer successful same-ID confirmation', async () => {
  const f = evaluationFixture()
  const campaign = await createToolGroupEvaluationCampaign(f.deps, f.actor, { suiteId: 'core-v1',
    trialIds: [f.selector().trialId], lineage: { kind: 'initial' }, creditBudgetIntent: { limitCredits: '100' } })
  let started!: () => void, release!: () => void
  const began = new Promise<void>(resolve => { started = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  f.deps.prepareCampaignFunding = async () => { started(); await held; throw new Error('Synthetic lost old ACK') }
  const old = prepareToolGroupEvaluationCampaign(f.deps, f.actor, campaign.campaignId)
  await began
  f.deps.prepareCampaignFunding = async context => fixtureCampaignPolicyReceipt(context)
  const current = await prepareToolGroupEvaluationCampaign(f.deps, f.actor, campaign.campaignId)
  assert.equal(current.funding.state, 'ready')
  release()
  assert.equal((await old).funding.state, 'ready')
  assert.equal(f.campaigns.length, 1)
  assert.equal(f.origins.length, 1)
})


test('historical unknowns outside a new root with no enclosing cap never inherit a false exposure proof', async () => {
  const f = setup()
  const campaign = await f.create() // SCRIPTED policy preparation only.
  const originalPolicy = f.policies.get(campaign.campaignId)!
  assert.equal(originalPolicy.evidence_complete, true)
  assert.equal(f.policies.size, 1, 'there is no enclosing organisation or team cap')
  f.legacyRows.push({ ...f.selector(), id: randomUUID(), organizationId: f.actor.tenant.organizationId,
    teamId: f.actor.tenant.teamId!, createdByUserId: f.actor.actor.actorId, sourceRevision: null,
    state: 'unknown', meteringStatus: 'unknown', invocationIds: [randomUUID()], usageEventIds: [randomUUID()],
    journal: [], result: null, failureCode: 'HISTORICAL_UNBOUNDED_PAYG',
    startedAt: new Date(Date.parse(campaign.createdAt) - 60_000), finishedAt: null })
  const historical = structuredClone(f.legacyRows[0])
  f.deps.scriptedCampaignExposureAuthority = undefined
  const safeRead = await getToolGroupEvaluationCampaign(f.deps, f.actor, campaign.campaignId)
  assert.equal(safeRead.funding.state, 'held')
  assert.equal(safeRead.funding.failureCode, 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE')
  assert.equal(safeRead.funding.policyId, campaign.funding.policyId)
  const writes = f.calls.filter(row => row === 'put').length
  const held = await prepareToolGroupEvaluationCampaign(f.deps, f.actor, campaign.campaignId)
  assert.equal(held.funding.state, 'held')
  assert.equal(held.funding.failureCode, 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE')
  await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId }), { code: 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE' })
  assert.equal(f.calls.filter(row => row === 'put').length, writes)
  assert.equal(f.policies.size, 1)
  assert.deepEqual(f.legacyRows[0], historical)
  assert.equal(f.rows.length, 0)
  assert.equal(f.configs.length, 0)
  assert.equal(f.usage.length, 0)
})

test('a native policy hook or an unmatched SCRIPTED adapter cannot enable production exposure authority', async () => {
  const f = evaluationFixture()
  f.deps.scriptedCampaignExposureAuthority!.inference = (() => { throw new Error('Not the paired adapter') }) as never
  const campaign = await createToolGroupEvaluationCampaign(f.deps, f.actor, { suiteId: 'core-v1',
    lineage: { kind: 'initial' }, trialIds: [f.selector().trialId], creditBudgetIntent: { limitCredits: '100' } })
  assert.equal(campaign.funding.state, 'held')
  assert.equal(campaign.funding.failureCode, 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE')
  assert.equal(f.rows.length, 0)
  assert.equal(f.configs.length, 0)
})

test('SCRIPTED exposure decisions must bind the exact plan, cap, policy, origin and request context', async () => {
  const f = evaluationFixture()
  f.deps.scriptedCampaignExposureAuthority!.check = async () => ({ kind: 'SCRIPTED', fundingScope: 'SCRIPTED',
    requiredAtomicFence: 'SCRIPTED', outcome: 'complete', contextHash: 'a'.repeat(64) })
  const campaign = await createToolGroupEvaluationCampaign(f.deps, f.actor, { suiteId: 'core-v1',
    lineage: { kind: 'initial' }, trialIds: [f.selector().trialId], creditBudgetIntent: { limitCredits: '100' } })
  assert.equal(campaign.funding.state, 'held')
  assert.equal(campaign.funding.failureCode, 'EVALUATION_EXPOSURE_CONTEXT_UNPROVEN')
  assert.equal(f.configs.length, 0)
})

for (const mode of ['enforce', 'degrade', 'off', 'warn'] as const) {
  test(`project-free admission ${mode === 'enforce' || mode === 'degrade' ? 'is unsupported' : 'is not blocked'} by an active ${mode} project policy`, async () => {
    const f = setup()
    f.actor.tenant.projectId = randomUUID() as never
    f.policies.set('project-policy', { ...billingCreditBudgetV1ConformanceFixture.budgets[0]!,
      policy_id: 'cbp_project', scope_type: 'project', scope_id: randomUUID(), mode,
      degrade_model: mode === 'degrade' ? 'fixed-existing-model' : null,
      degrade_provider: mode === 'degrade' ? 'fixed-existing-provider' : null })
    const campaign = await f.create() // The only positive authority here is explicitly SCRIPTED.
    const unsupported = mode === 'enforce' || mode === 'degrade'
    assert.equal(campaign.funding.state, unsupported ? 'held' : 'ready')
    if (unsupported) {
      assert.equal(campaign.funding.failureCode, 'EVALUATION_PROJECT_FREE_ADMISSION_UNSUPPORTED')
      await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
        { trialId: f.selector().trialId }), { code: 'EVALUATION_PROJECT_FREE_ADMISSION_UNSUPPORTED' })
      assert.equal(f.calls.filter(row => row === 'put').length, 0)
    }
    assert.equal(f.origins[0]!.projectId, null)
    assert.equal(f.rows.length, 0)
    assert.equal(f.configs.length, 0)
  })
}

test('losing exposure authority between SCRIPTED turns prevents the next physical dispatch', async () => {
  const f = evaluationFixture()
  const campaign = await createToolGroupEvaluationCampaign(f.deps, f.actor, { suiteId: 'core-v1',
    lineage: { kind: 'initial' }, trialIds: [f.selector().trialId], creditBudgetIntent: { limitCredits: '100' } })
  f.toolCalls([{ toolCallId: 'scripted-catalog', toolName: 'tool_catalog', arguments: { action: 'list' } }])
  f.beforeAnswer(async () => { f.deps.scriptedCampaignExposureAuthority = undefined })
  const result = await runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
    { trialId: f.selector().trialId })
  assert.equal(result.failureCode, 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE')
  assert.equal(f.calls.length, 1, 'no second adapter dispatch after exposure became unproved')
  assert.equal(f.rows.length, 1, 'the original claim remains permanently held')
  assert.equal(f.campaigns[0]!.fundingState, 'held')
})
