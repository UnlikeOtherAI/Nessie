import assert from 'node:assert/strict'
import test from 'node:test'
import { runLoop } from './tool-authorization.fixture.js'
import { normalizeAdvertisingArguments } from '../advertising-arguments.js'
import { reviewedCampaign } from '../advertising-campaign.js'
import { autoReviewRule, suspendedApproval } from './tool-authorization.assertions.js'

test('a campaign edit binds the reviewed revision to the original human even when automatic review allows it', async () => {
  const revision = '2026-11-30T12:00:00.000Z'
  const scope = { projectId: 'client-a', campaignId: 'spring' }
  const row = { project_id: scope.projectId, id: scope.campaignId, status: 'DRAFT', updated_at: revision }
  const cases: [string, Record<string, unknown>][] = [
    ['adgoes_campaign_update', { valueProposition: 'Approved brief' }],
    ['adgoes_campaign_update', { estimation_snapshot: { scenarios: { base: 20 }, confidence: { score: 75, level: 'high' } } }],
    ['adgoes_campaign_details_update', { subtitle: 'Reviewed subtitle' }],
    ['adgoes_campaign_copy_update', { language: 'fr', platforms: { reddit: { title: 'Lire' } } }],
  ]
  for (const [name, edit] of cases) {
    const input = { toolName: name, advertisingWriteNames: [name],
      mcpTools: { [name]: { inputSummary: name, success: true, output: 'changed' } },
      rules: [autoReviewRule(name)], reviewer: 'allow' as const,
      readAdvertisingReview: async (args: Record<string, unknown>) => reviewedCampaign(args, row, name)
        ? { advertisingCampaignRevision: row.updated_at } : null }
    row.updated_at = revision
    const args = { ...scope, ...edit, expectedUpdatedAt: revision }
    const parked = await runLoop({ ...input, toolArgs: args })
    assert.deepEqual(parked.approvedMcp, [])
    assert.equal(suspendedApproval(parked.result, name), 'approval-1')
    const approval = parked.fake.approvalRequests[0]!
    assert.ok(approval.requiredApproverUserId)
    assert.deepEqual(JSON.parse((approval.context as { inputSummary: string }).inputSummary), args)
    assert.deepEqual((approval.resumeState as { args: unknown }).args, args)
    const allowed = await runLoop({ ...input, toolArgs: args, advertisingContinuation: { approval, args } })
    assert.deepEqual(allowed.approvedMcp, [{ args, approved: true }])
    row.updated_at = '2026-11-30T12:00:00.001Z'
    const stale = await runLoop({ ...input, toolArgs: args, advertisingContinuation: { approval, args } })
    assert.deepEqual(stale.approvedMcp, [])
    assert.equal(stale.fake.approvalRequests[0]?.proofConsumedAt, null)
    const fresh = await runLoop({ ...input, toolArgs: args })
    assert.deepEqual(fresh.fake.approvalRequests, [])
    const missing = await runLoop({ ...input, toolArgs: { ...scope, ...edit } })
    assert.deepEqual(missing.fake.approvalRequests, [])
  }
})

test('specialist assignment approves its frozen client, account and cost before one continuation dispatch', async () => {
  const name = 'adgoes_deployment_set_status'
  const args = { projectId: 'client-a', accountId: 'cafe\u0301', platform: 'meta', status: 'ACTIVE',
    adId: 'ad', campaignId: 'spring', expectedUpdatedAt: '2026-11-30T00:00:00Z', confirm: true,
    expectedStartAt: '2026-12-01T00:00:00Z', expectedEndAt: '2026-12-03T00:00:00Z', expectedMaximumAmount: 40,
    expectedDailyBudget: 20, expectedCurrency: 'EUR', expectedTimeZone: 'Europe/Prague' }
  const input = { toolName: name, toolArgs: args, advertisingWriteNames: [name], specialistAssignment: true,
    verifyAdvertisingReceipt: async (frozen: Record<string, unknown>) => frozen.expectedMaximumAmount === 40 && frozen.projectId === 'client-a',
    mcpTools: { [name]: { inputSummary: name, success: true, output: 'receipt' } } }
  const parked = await runLoop(input)
  assert.equal(suspendedApproval(parked.result, name), 'approval-1')
  assert.deepEqual(parked.approvedMcp, [])
  const approval = parked.fake.approvalRequests[0]!
  const card = approval.context as Record<string, unknown>
  const frozen = (approval.resumeState as { args: typeof args }).args
  assert.equal(frozen.accountId, 'café')
  assert.equal(card.advertisingAccount, frozen.accountId)
  assert.equal(card.advertisingDailyBudget, 20)
  assert.equal(card.advertisingCurrency, 'EUR')
  assert.equal(card.advertisingSpend, true)
  assert.equal(card.advertisingMaximum, 40)
  assert.equal(card.advertisingStart, args.expectedStartAt)
  assert.equal(card.advertisingEnd, args.expectedEndAt)
  assert.deepEqual(JSON.parse(String(card.inputSummary)), frozen)
  const allowed = await runLoop({ ...input, advertisingContinuation: { approval, args: frozen } })
  assert.deepEqual(allowed.approvedMcp, [{ args: frozen, approved: true }])
  assert.ok(allowed.fake.approvalRequests[0]?.proofConsumedAt instanceof Date)
  const denied = await runLoop({ ...input, advertisingContinuation: { approval, args: { ...frozen, projectId: 'client-b' } } })
  assert.deepEqual(denied.approvedMcp, [])
  const stale = await runLoop({ ...input, verifyAdvertisingReceipt: async () => false,
    advertisingContinuation: { approval, args: frozen } })
  assert.deepEqual(stale.approvedMcp, [])
  const unavailable = await runLoop({ ...input, verifyAdvertisingReceipt: async () => false })
  assert.deepEqual(unavailable.fake.approvalRequests, [])
})

test('NFC key collisions and missing monetary terms cannot reach approval', async () => {
  const name = 'adgoes_targeting_set'
  const args = { projectId: 'a', global_defaults: { 'é': 'one', 'e\u0301': 'two' } }
  const harness = await runLoop({ toolName: name, toolArgs: args, advertisingWriteNames: [name],
    mcpTools: { [name]: { inputSummary: name, success: true, output: 'changed' } } })
  assert.deepEqual(harness.fake.approvalRequests, [])
  assert.deepEqual(harness.approvedMcp, [])
  assert.throws(() => normalizeAdvertisingArguments({ status: 'ACTIVE' }, 'adgoes_deployment_set_status'))
  assert.throws(() => normalizeAdvertisingArguments({ dailyBudget: 10 }, 'adgoes_deployment_update_budget'))
  assert.throws(() => normalizeAdvertisingArguments({ dailyBudget: 10 }, 'adgoes_deploy_paused_ad'))
  const deploy = { dailyBudget: 20, expectedCurrency: 'EUR', expectedTimeZone: 'UTC',
    expectedAdUpdatedAt: '2026-11-28T13:00:00Z', expectedTargetingUpdatedAt: '2026-11-29T18:15:00Z' }
  assert.deepEqual(normalizeAdvertisingArguments(deploy, 'adgoes_deploy_paused_ad'), deploy)
  assert.throws(() => normalizeAdvertisingArguments({ ...deploy, expectedTargetingUpdatedAt: null }, 'adgoes_deploy_paused_ad'))
  assert.throws(() => normalizeAdvertisingArguments({ ...deploy, expectedAdUpdatedAt: null }, 'adgoes_deploy_paused_ad'))
  assert.deepEqual(normalizeAdvertisingArguments({ status: 'PAUSED' }, 'adgoes_deployment_set_status'), { status: 'PAUSED' })
})

test('the paused deployment card freezes the actual creative and targeting and rechecks them before execution', async () => {
  const name = 'adgoes_deploy_paused_ad'
  const args = { projectId: 'client', adId: 'ad', campaignId: 'campaign', platform: 'amazon', accountId: 'retail',
    expectedCurrency: 'EUR', expectedTimeZone: 'Europe/Prague', expectedAdUpdatedAt: '2026-11-01T15:00:00Z',
    expectedTargetingUpdatedAt: '2026-11-01T16:00:00Z', dailyBudget: 12.5, startAt: '2026-12-05T00:00:00Z', endAt: '2026-12-07T00:00:00Z' }
  const review = { advertisingStatus: 'PAUSED', advertisingReservation: 25, advertisingCreative: { id: 'ad', platform: 'AMAZON' },
    advertisingTargeting: { revision: args.expectedTargetingUpdatedAt, criteria: { amazon: {
      productIdType: 'SKU', productId: 'BLUE-MUG', bid: 0.5, target: { kind: 'keyword', keyword: 'blue mug', matchType: 'EXACT' },
    } } } }
  const input = { toolName: name, toolArgs: args, advertisingWriteNames: [name], specialistAssignment: true,
    mcpTools: { [name]: { inputSummary: name, success: true, output: 'receipt' } }, readAdvertisingReview: async () => review }
  const pending = await runLoop(input)
  assert.equal(suspendedApproval(pending.result, name), 'approval-1')
  const approval = pending.fake.approvalRequests[0]!
  const card = approval.context as Record<string, unknown>
  for (const [key, value] of Object.entries(review)) assert.deepEqual(card[key], value)
  const frozen = { ...args, expectedReservationAmount: review.advertisingReservation }
  assert.deepEqual((approval.resumeState as { args: unknown }).args, frozen)
  assert.deepEqual(JSON.parse(String(card.inputSummary)), frozen)
  const resumed = await runLoop({ ...input, advertisingContinuation: { approval, args: frozen } })
  assert.deepEqual(resumed.approvedMcp, [{ args: frozen, approved: true }])
  const wrong = await runLoop({ ...input, toolArgs: { ...args, expectedReservationAmount: 50 } })
  assert.deepEqual(wrong.fake.approvalRequests, [])
  const missing = await runLoop({ ...input, advertisingContinuation: { approval, args } })
  assert.deepEqual(missing.approvedMcp, [])
  const changed = await runLoop({ ...input, readAdvertisingReview: async () => ({ ...review, advertisingCreative: { id: 'other' } }),
    advertisingContinuation: { approval, args: frozen } })
  assert.deepEqual(changed.approvedMcp, [])
  const unavailable = await runLoop({ ...input, readAdvertisingReview: async () => null })
  assert.deepEqual(unavailable.fake.approvalRequests, [])
})
