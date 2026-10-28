import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { billingCreditBudgetV1ConformanceFixture, type BillingCreditBudgetV1 } from '@unlikeotherai/billing-statement-protocol'
import { createToolGroupEvaluationCampaign, runToolGroupEvaluationCampaignTrial } from '../src/services/tool-group-evaluation-campaigns.js'
import { prepareToolGroupEvaluationCampaign } from '../src/services/tool-group-campaign-funding.js'
import { evaluationFixture, fixtureCampaignPolicyReceipt } from './tool-group-evaluation-fixture.js'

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
      return { ...billingCreditBudgetV1ConformanceFixture, product: 'nessie',
        organization_id: f.actor.actionContext.uoaIdentity!.organizationId,
        team_id: f.actor.actionContext.uoaIdentity!.teamId, budgets: [...policies.values()] }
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
  const create = (lineage: unknown = { kind: 'initial' }) => createToolGroupEvaluationCampaign(f.deps, f.actor, {
    suiteId: 'core-v1', trialIds: [f.selector().trialId], lineage, creditBudgetIntent: { limitCredits: '100' },
  })
  return { ...f, create, calls, policies }
}

test('finite preparation binds the real campaign UUID/birth and confirms exact canonical policy before inference', async () => {
  const f = setup()
  f.actor.tenant.projectId = randomUUID() as never
  const campaign = await f.create()
  assert.equal(campaign.funding.state, 'ready')
  assert.equal(f.origins.length, 1)
  assert.equal(f.origins[0]!.runId, campaign.campaignId)
  assert.equal(f.origins[0]!.projectId, null)
  assert.equal(f.origins[0]!.admittedAt.toISOString(), campaign.createdAt)
  assert.deepEqual(f.calls, [`register:${campaign.campaignId}`, 'get', 'put', 'get'])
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

test('lost policy acknowledgement recovers the same campaign and intent without another policy write', async () => {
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
    assert.equal(held.funding.state, 'unknown')
    assert.equal(f.policies.get(held.campaignId)!.limit_credits, '101')
    const again = await prepareToolGroupEvaluationCampaign(f.deps, f.actor, held.campaignId)
    assert.equal(again.funding.state, 'unknown')
    assert.equal(again.funding.failureCode, 'EVALUATION_FUNDING_POLICY_CONFLICT')
    assert.equal(f.calls.filter(row => row === 'put').length, conflicting ? 0 : 1)
    assert.equal(f.rows.length, 0)
  })
}

test('canonical applicable unknown obligations and exhausted caps fence all fresh attempts', async () => {
  for (const unknown of [true, false]) {
    const f = setup()
    const campaign = await f.create()
    const policy = f.policies.get(campaign.campaignId)!
    f.policies.set('organization-policy', { ...policy, policy_id: 'cbp_organization',
      scope_type: 'organization', scope_id: f.actor.actionContext.uoaIdentity!.organizationId,
      period: 'monthly', evidence_complete: !unknown, remaining_credits: unknown ? null : '0' })
    await assert.rejects(runToolGroupEvaluationCampaignTrial(f.deps, f.actor, campaign.campaignId,
      { trialId: f.selector().trialId }), { code: unknown ? 'EVALUATION_FUNDING_EXPOSURE_UNKNOWN' : 'EVALUATION_BUDGET_BLOCKED' })
    assert.equal(f.rows.length, 0)
    assert.equal(f.usage.length, 0)
  }
})

test('funding preserves the captured root cap and refuses an unrepresentable intermediate parent', async () => {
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
