import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeAdvertisingArguments } from './advertising-arguments.js'
import { advertisingBudgetSource } from '@nessie/schemas'
import { budgetTermsConflict, verifiedAverageBudgetTerms } from './advertising-budget.js'
import { confirmedAdvertisingEdit } from './advertising-outcome.js'
import { verifiedAdvertisingReport, verifiedDeploymentObservation } from './advertising-observation.js'
import { publicAdvertisingAssetResult, containsPrivateAssetTransfer, publicAdvertisingCreative } from './advertising-assets.js'
import { advertisingCreativeReview, advertisingDeliveryDates, advertisingTargetingReview } from './advertising-review.js'
import { advertisingReceiptMatches, completeDeploymentReceipt } from './advertising-receipt.js'

const receipt = { variant_id: 'ad', account_id: 'acct', platform: 'META', status: 'PAUSED', billing_days: 3,
  start_at: '2026-03-27T19:00:00Z', end_at: '2026-03-29T20:00:00Z', updated_at: '2026-03-25T10:00:00Z',
  currency: 'EUR', time_zone: 'Europe/Prague', daily_budget: '10.25', maximum_amount: '30.75' }
const args = { projectId: 'client', campaignId: 'campaign', adId: 'ad', accountId: 'acct', platform: 'meta',
  expectedCurrency: 'EUR', expectedTimeZone: 'Europe/Prague', expectedStartAt: receipt.start_at, expectedEndAt: receipt.end_at,
  expectedUpdatedAt: receipt.updated_at, expectedMaximumAmount: 30.75, status: 'ACTIVE', expectedDailyBudget: 10.25 }

test('a team acknowledgment requires one resolved alert matching the exact approved ID', async () => {
  const alertId = 'f0c79b34-9555-438a-af64-e8504b36d1a3'
  const acknowledged = { id: alertId, is_resolved: true, resolved_at: receipt.updated_at }
  const name = 'adgoes_team_alert_acknowledge'
  assert.deepEqual(normalizeAdvertisingArguments({ alertId }, name), { alertId })
  assert.throws(() => normalizeAdvertisingArguments({ alertId, projectId: 'some-project' }, name))
  assert.throws(() => normalizeAdvertisingArguments({ alertId: 'all' }, name))
  const verify = (result: unknown, saved = acknowledged) =>
    confirmedAdvertisingEdit(name, { alertId }, saved, async (tool, input) => {
      assert.equal(tool, 'adgoes_team_alerts_list')
      assert.deepEqual(input, { alertId, is_resolved: 'true' })
      return result
    })
  assert.equal(await verify({ alerts: [acknowledged] }), true)
  for (const alerts of [[], [acknowledged, acknowledged], [{ ...acknowledged, id: 'other' }],
    [{ ...acknowledged, is_resolved: false }]]) assert.equal(await verify({ alerts }), false)
  assert.equal(await verify({ alerts: [acknowledged] }, { ...acknowledged, id: 'other' }), false)
  assert.equal(await verify({ alerts: [acknowledged] }, { ...acknowledged, resolved_at: '' }), false)
})

test('native delivery dates use the verified schedule zone and exclude the final midnight across DST', () => {
  const input = { platform: 'microsoft', expectedTimeZone: 'EasternTimeUSCanada',
    expectedStartAt: '2026-03-07T05:00:00Z', expectedEndAt: '2026-03-10T04:00:00Z' }
  assert.deepEqual(advertisingDeliveryDates(input, 'America/New_York'), {
    advertisingDeliveryDates: '2026-03-07 – 2026-03-09 (America/New_York)' })
  assert.deepEqual(advertisingDeliveryDates(input, 'EasternTimeUSCanada'), {})
  assert.deepEqual(advertisingDeliveryDates(input, null), {})
})

test('activation seals the stored maximum and daily rate; edits use the receipt’s billing days', () => {
  const activate = 'adgoes_deployment_set_status', update = 'adgoes_deployment_update_budget'
  assert.equal(advertisingReceiptMatches(activate, args, receipt), true)
  const proposed = { ...args, dailyBudget: 13.25, expectedMaximumAmount: 39.75 }
  assert.equal(advertisingReceiptMatches(update, proposed, receipt), true)
  assert.equal(advertisingReceiptMatches(update, { ...args, dailyBudget: 13.25 }, receipt), false)
  for (const changed of [{ billing_days: 0 }, { updated_at: receipt.end_at }, { start_at: receipt.updated_at },
    { end_at: receipt.start_at }, { currency: 'USD' }, { time_zone: 'UTC' }, { account_id: 'different' },
    { platform: 'GOOGLE' }, { daily_budget: '13.25' }, { maximum_amount: '30.74' }, { variant_id: 'other' }]) {
    assert.equal(advertisingReceiptMatches(activate, args, { ...receipt, ...changed }), false)
  }
})

test('partial and failed provider receipts never confirm a deployment write', () => {
  for (const status of ['CREATING', 'ACTIVATING', 'PAUSING', 'UPDATING_BUDGET', 'NEEDS_RECONCILIATION', 'REJECTED', 'unknown']) {
    assert.equal(completeDeploymentReceipt('adgoes_deployment_refresh', args, { ...receipt, status }), false)
  }
  assert.equal(completeDeploymentReceipt('adgoes_deployment_set_status', args, receipt), false)
  assert.equal(completeDeploymentReceipt('adgoes_deploy_paused_ad', args, receipt), false)
})

test('a LinkedIn ad can be verified directly under its paused provider campaign', async () => {
  const started = Date.now()
  const change = { ...args, platform: 'linkedin', expectedAdUpdatedAt: receipt.updated_at, expectedReservationAmount: 30.75,
    expectedTargetingUpdatedAt: receipt.updated_at, dailyBudget: 10.25,
    startAt: receipt.start_at, endAt: receipt.end_at }
  const observed = { version: 1, operation: 'deploy_paused', projectId: args.projectId, campaignId: args.campaignId,
    adId: args.adId, platform: change.platform, accountId: args.accountId, providerCampaignId: 'provider',
    providerGroupId: null, externalAdId: 'provider-ad', observedAt: new Date(started).toISOString(),
    parentState: 'PAUSED', groupState: null, adState: 'PAUSED', terms: { currency: receipt.currency,
      timeZone: receipt.time_zone, dailyBudget: change.dailyBudget, startAt: change.startAt, endAt: change.endAt,
      maximumAmount: 30.75, localReservationAmount: 30.75 } }
  const row = { ...receipt, platform: 'LINKEDIN', campaign_id: 'provider', ad_set_id: null,
    external_ad_id: 'provider-ad', ad_revision: receipt.updated_at, targeting_revision: receipt.updated_at,
    operationEvidence: observed }
  const tool = 'adgoes_deploy_paused_ad'
  const accounts = [{ platform: 'LINKEDIN', accountId: args.accountId, timeZone: receipt.time_zone, currency: receipt.currency }]
  assert.equal((await verifiedDeploymentObservation(tool, change, row, started,
    async name => name === 'adgoes_platform_accounts_list' ? accounts : row))?.complete, true)
  assert.equal(completeDeploymentReceipt(tool, { ...change, expectedReservationAmount: 20.5 }, row), false)
  assert.equal(completeDeploymentReceipt(tool, { ...change, platform: 'microsoft' }, { ...row, platform: 'MICROSOFT' }),
    false)
})

test('paused deployment binds the saved ad revision, effective market targeting, asset and schedule ceiling', () => {
  const name = 'adgoes_deploy_paused_ad'
  const deploy = { ...args, startAt: receipt.start_at, endAt: receipt.end_at, dailyBudget: 2.50,
    expectedAdUpdatedAt: receipt.updated_at, expectedTargetingUpdatedAt: receipt.updated_at }
  const ad = { id: 'ad', status: 'APPROVED', platform: 'META', country_code: 'CZ', language: 'cs', updatedAt: receipt.updated_at,
    headlines: ['Spring'], image_url: 'https://assets.example/one.jpg', effectiveTargeting: { country: 'CZ' },
    targetingStatus: 'APPROVED', targetingUpdatedAt: receipt.updated_at }
  const review = advertisingCreativeReview(name, deploy, ad, receipt.time_zone)
  assert.ok(review)
  assert.equal(review.advertisingMaximum, 7.5)
  assert.equal(review.advertisingStatus, 'PAUSED')
  assert.equal((review.advertisingCreative as Record<string, unknown>).image_url, ad.image_url)
  assert.deepEqual(review.advertisingTargeting, { revision: receipt.updated_at, criteria: ad.effectiveTargeting })
  for (const change of [{ id: 'other' }, { targetingStatus: 'DRAFT' }, { status: 'REJECTED' },
    { platform: 'AMAZON' }, { updatedAt: receipt.start_at }, { targetingUpdatedAt: receipt.start_at }]) {
    assert.equal(advertisingCreativeReview(name, deploy, { ...ad, ...change }, receipt.time_zone), null)
  }
  const amazon = { ...ad, platform: 'AMAZON', effectiveTargeting: { amazon: { productIdType: 'ASIN', productId: 'B123456789',
    bid: 0.75, target: { kind: 'product', asin: 'B987654321' } } } }
  assert.deepEqual(advertisingCreativeReview(name, { ...deploy, platform: 'amazon' }, amazon, receipt.time_zone)?.advertisingTargeting,
    { revision: receipt.updated_at, criteria: amazon.effectiveTargeting })
  assert.equal(advertisingCreativeReview(name, { ...deploy, platform: 'amazon' }, { ...amazon, effectiveTargeting: {} }, receipt.time_zone), null)
  const newYork = { ...deploy, expectedTimeZone: 'America/New_York', startAt: '2026-11-01T04:00:00Z', endAt: '2026-11-02T05:00:00Z' }
  assert.equal(advertisingCreativeReview(name, newYork, ad, 'America/New_York')?.advertisingMaximum, 2.5)
  assert.equal(advertisingCreativeReview(name, { ...newYork, platform: 'google', dailyBudget: 2.341, expectedCurrency: 'KWD' },
    { ...ad, platform: 'GOOGLE' }, 'America/New_York')?.advertisingMaximum, 2.341)
  assert.equal(advertisingCreativeReview(name, { ...newYork, expectedReservationAmount: 5 }, ad, 'America/New_York'), null)
  assert.equal(advertisingCreativeReview(name, newYork, ad, 'unknown'), null)
  const acrossMidnight = { ...newYork, startAt: '2026-11-02T04:59:00Z', endAt: '2026-11-02T05:01:00Z' }
  assert.equal(advertisingCreativeReview(name, acrossMidnight, ad, 'America/New_York')?.advertisingMaximum, 5)
  const stored = { ...receipt, time_zone: newYork.expectedTimeZone, start_at: newYork.startAt, end_at: newYork.endAt,
    billing_days: 1, maximum_amount: 10.25, local_reservation_amount: 10.25 }
  const next = { ...args, expectedTimeZone: stored.time_zone, expectedStartAt: stored.start_at,
    expectedEndAt: stored.end_at, expectedMaximumAmount: 10.25 }
  assert.equal(advertisingReceiptMatches('adgoes_deployment_set_status', next, stored), true)
  assert.equal(advertisingReceiptMatches('adgoes_deployment_update_budget', { ...next, dailyBudget: 12, expectedMaximumAmount: 12 }, stored), true)
  assert.equal(advertisingReceiptMatches('adgoes_deployment_set_status', next, { ...stored, local_reservation_amount: 20.5 }), false)
})

test('asset reads and handoffs project approved metadata and never expose transfer credentials', () => {
  const id = '28d93945-f187-4f58-99d4-eb9e5bc35245'
  const asset = { id, name: 'spring.jpg', kind: 'image', mimeType: 'image/jpeg', sha256: 'a'.repeat(64),
    size: 4096, width: 1200, height: 800, createdAt: receipt.updated_at }
  const privateResult = { ...asset, url: 'https://example.test/api/v1/creative-assets/delivery?token=private',
    headers: { Authorization: 'Bearer private' } }
  assert.deepEqual(publicAdvertisingAssetResult('adgoes_asset_get', { assetId: id }, privateResult), asset)
  assert.deepEqual(publicAdvertisingAssetResult('adgoes_assets_list', {}, [privateResult]), [asset])
  assert.equal(publicAdvertisingAssetResult('adgoes_asset_get', { assetId: 'other' }, privateResult), null)
  assert.equal(publicAdvertisingAssetResult('adgoes_asset_upload_begin', { projectId: id }, privateResult), null)
  const person = { kind: 'human_upload', url: 'https://app.adgoes.live/assets?projectId=' + id }
  assert.deepEqual(publicAdvertisingAssetResult('adgoes_asset_upload_begin', { projectId: id }, person), { pendingHumanUpload: true })
  assert.equal(publicAdvertisingAssetResult('adgoes_asset_upload_begin', { projectId: 'other' }, person), null)
  assert.equal(publicAdvertisingAssetResult('adgoes_asset_upload_begin', { projectId: id }, { ...person, headers: {} }), null)
  assert.equal(containsPrivateAssetTransfer(JSON.stringify(privateResult)), true)
  const ad = { id: 'ad', platform: 'META', updatedAt: receipt.updated_at, creativeAssetId: id, image_url: privateResult.url }
  assert.deepEqual(publicAdvertisingCreative(ad), { id: 'ad', platform: 'META', updatedAt: receipt.updated_at, creativeAssetId: id })
  const reviewArgs = { decision: 'APPROVED', adId: 'ad', expectedUpdatedAt: receipt.updated_at }
  assert.equal(advertisingCreativeReview('adgoes_ad_review', reviewArgs, ad), null)
  const preview = advertisingCreativeReview('adgoes_ad_review', reviewArgs, { ...ad, creativeAsset: privateResult })
  assert.deepEqual(preview?.advertisingAsset, asset)
  assert.equal(containsPrivateAssetTransfer(JSON.stringify(preview)), false)
})

test('Amazon and Microsoft average terms pin the verified account policy, reservation and exact offer', () => {
  assert.equal(budgetTermsConflict([{ type: 'text', text: 'Review the current provider budget policy, possible overdelivery and reservation' }]), true)
  assert.equal(budgetTermsConflict([{ type: 'text', text: 'Account unavailable' }, null, {}]), false)
  const native = { ...receipt, campaign_id: 'external', platform: 'AMAZON', budget_mode: 'PROVIDER_AVERAGE_DAILY',
    local_reservation_amount: receipt.maximum_amount, maximum_amount: null }
  const offer = { version: 1, mode: 'PROVIDER_AVERAGE_DAILY', policyId: 'AMAZON_SP_DAILY_V1',
    sourceUrl: advertisingBudgetSource.amazon, billingPeriod: 'CALENDAR_MONTH',
    aggregateRule: 'AVERAGE_DAILY_TIMES_DAYS_IN_MONTH', platform: 'amazon', accountId: args.accountId,
    providerCampaignId: native.campaign_id, receiptRevision: native.updated_at, startAt: native.start_at,
    endAt: native.end_at, currentDailyBudget: 10.25, dailyBudget: 10.25, currency: 'EUR', timeZone: args.expectedTimeZone,
    overdelivery: { basis: 'UNUSED_DAILY_BUDGET', maximumAdditionalPercent: 25 },
    verifiedBillingPeriodLimit: null, providerFlightHardCap: null, localReservationAmount: 30.75 }
  const base = { ...args, expectedMaximumAmount: undefined }
  const activate = 'adgoes_deployment_set_status'
  const change = { ...base, platform: 'amazon', expectedBudgetTerms: offer }
  assert.deepEqual(verifiedAverageBudgetTerms(activate, change, offer), offer)
  assert.equal(advertisingReceiptMatches(activate, change, native), true)
  assert.equal(advertisingReceiptMatches(activate, change, { ...native, maximum_amount: '30.75' }), false)
  for (const stale of [{ accountId: 'other' }, { providerCampaignId: 'elsewhere' }, { localReservationAmount: 100 },
    { overdelivery: { basis: 'UNUSED_DAILY_BUDGET', maximumAdditionalPercent: 100 } }, { receiptRevision: native.end_at }]) {
    assert.equal(verifiedAverageBudgetTerms(activate, change, { ...offer, ...stale }), null)
  }
  assert.equal(verifiedAverageBudgetTerms(activate, { ...change, expectedMaximumAmount: 30.75 }, offer), null)
  assert.equal(advertisingReceiptMatches(activate, change, { ...native, campaign_id: 'other' }), false)
  const microsoft = { ...offer, platform: 'microsoft', sourceUrl: advertisingBudgetSource.microsoft, policyId: 'MICROSOFT_SEARCH_DAILY_STANDARD_V1',
    aggregateRule: 'CALENDAR_MONTH_DAYS_RECALCULATED_ON_EDIT',
    overdelivery: { basis: 'VARIABLE_DAILY_TRAFFIC', maximumAdditionalPercent: null } }
  assert.deepEqual(verifiedAverageBudgetTerms(activate, { ...base, platform: 'microsoft', expectedBudgetTerms: microsoft },
    microsoft), microsoft)
})

test('a native budget edit keeps the authorised offer and confirms the newly observed daily rate', async () => {
  const now = new Date().toISOString()
  const approved = { version: 1, mode: 'PROVIDER_AVERAGE_DAILY', platform: 'microsoft',
    policyId: 'MICROSOFT_SEARCH_DAILY_STANDARD_V1', sourceUrl: advertisingBudgetSource.microsoft,
    accountId: args.accountId, providerCampaignId: 'provider', receiptRevision: receipt.updated_at,
    currentDailyBudget: 10.25, dailyBudget: 12, currency: 'EUR', timeZone: receipt.time_zone,
    startAt: receipt.start_at, endAt: receipt.end_at, billingPeriod: 'CALENDAR_MONTH',
    aggregateRule: 'CALENDAR_MONTH_DAYS_RECALCULATED_ON_EDIT', verifiedBillingPeriodLimit: null,
    providerFlightHardCap: null, localReservationAmount: 36,
    overdelivery: { basis: 'VARIABLE_DAILY_TRAFFIC', maximumAdditionalPercent: null } }
  const change = { ...args, expectedMaximumAmount: undefined, platform: 'microsoft', expectedBudgetTerms: approved,
    dailyBudget: 12 }
  const terms = { dailyBudget: 12, currency: 'EUR', timeZone: receipt.time_zone, startAt: receipt.start_at,
    endAt: receipt.end_at, maximumAmount: null, localReservationAmount: 36,
    nativeBudgetTerms: { ...approved, currentDailyBudget: 12 } }
  const evidence = { version: 1, operation: 'update_budget', observedAt: now, projectId: args.projectId,
    campaignId: args.campaignId, adId: args.adId, platform: change.platform, accountId: args.accountId,
    providerCampaignId: 'provider', providerGroupId: 'group', externalAdId: 'provider-ad',
    parentState: 'PAUSED', groupState: 'PAUSED', adState: 'PAUSED', terms }
  const result = { ...receipt, platform: 'MICROSOFT', daily_budget: '12', maximum_amount: null,
    local_reservation_amount: '36', provider_budget_terms: approved, budget_mode: 'PROVIDER_AVERAGE_DAILY',
    updated_at: now, campaign_id: 'provider', ad_set_id: 'group', external_ad_id: 'provider-ad', operationEvidence: evidence }
  const verify = (row: typeof result) => verifiedDeploymentObservation('adgoes_deployment_update_budget', change, row,
    Date.parse(now), async () => row)
  assert.equal((await verify(result))?.complete, true)
  assert.equal(await verify({ ...result, operationEvidence: { ...evidence,
    terms: { ...terms, nativeBudgetTerms: approved } } }), null)
  assert.equal(await verify({ ...result, operationEvidence: { ...evidence, groupState: 'ACTIVE' } }), null)
})

test('targeting approvals show exact criteria and reject another campaign or a stale replacement', () => {
  const campaign = { id: 'criteria', campaign_id: 'campaign', status: 'generated', updated_at: receipt.updated_at,
    global_defaults: { age: 25 }, country_overrides: { GB: { language: 'en' } }, platform_overrides: {} }
  const approval = advertisingTargetingReview('adgoes_targeting_approve', args, campaign)
  assert.deepEqual(approval?.advertisingTargeting, { id: campaign.id, revision: campaign.updated_at, criteria: {
    global_defaults: campaign.global_defaults, platform_overrides: campaign.platform_overrides,
    country_overrides: campaign.country_overrides } })
  assert.equal(advertisingTargetingReview('adgoes_targeting_approve', args, { ...campaign, campaign_id: 'other' }), null)
  const replacement = { sourceAdId: 'prior', targeting: { keyword: 'spring' }, targetingUpdatedAt: receipt.updated_at }
  assert.equal(advertisingTargetingReview('adgoes_replacement_targeting_approve', args, replacement), null)
  assert.ok(advertisingTargetingReview('adgoes_replacement_targeting_approve',
    { ...args, expectedTargetingUpdatedAt: receipt.updated_at }, replacement))
})

const campaignScope = { projectId: 'client', campaignId: 'campaign' }
const approvedCampaignRevision = '2026-03-25T09:59:59.999Z'
const campaignRow = { id: campaignScope.campaignId, project_id: campaignScope.projectId,
  updated_at: receipt.updated_at, status: 'DRAFT' }
type CampaignFields = Record<string, unknown>
function confirmCampaign(proposed: CampaignFields, acknowledged: CampaignFields, observed = acknowledged,
  prior?: CampaignFields, name = 'adgoes_campaign_update') {
  const args = { ...campaignScope, ...(name === 'adgoes_campaign_update' && { expectedUpdatedAt: approvedCampaignRevision }),
    ...proposed }
  return confirmedAdvertisingEdit(name, args, acknowledged, async (tool, input) => {
    assert.equal(tool, 'adgoes_campaign_get')
    assert.deepEqual(input, campaignScope)
    return observed
  }, prior)
}

test('receipt and scoped readback of the unchanged campaign cannot confirm the approved brief', async () => {
  const approved = { valueProposition: '  Approved disposable draft brief  ' }
  const old = { ...campaignRow, value_proposition: 'Original brief' }
  const changed = { ...old, value_proposition: 'Approved disposable draft brief' }
  assert.equal(await confirmCampaign(approved, old), false)
  assert.equal(await confirmCampaign({ ...approved, expectedUpdatedAt: receipt.updated_at }, changed), false)
  assert.equal(await confirmCampaign(approved, changed, old), false)
  assert.equal(await confirmCampaign(approved, changed, { ...changed, updated_at: '2027-01-01T01:00:00Z' }), false)
  assert.equal(await confirmCampaign(approved, changed, { ...changed, project_id: 'other' }), false)
  assert.equal(await confirmCampaign(approved, changed), true)
  assert.equal(await confirmCampaign({ valueProposition: '' }, { ...old, value_proposition: '' }), true)
})

test('canonical campaign names, destination, markets, targeting and platform allocations bind to approval', async () => {
  const input = { name: '  Launch  ', destinationUrl: 'https://shop.example/', markets: 'Britain;USA;United States',
    goal: ' traffic ', industry: ' saas ', funnel_type: '', platforms: ['REDDIT', 'Google', 'LinkedIn', 'reddit'] }
  const saved: CampaignFields = { ...campaignRow, product_category: 'Launch', value_proposition: 'Independent brief',
    destination_url: input.destinationUrl, markets: ['GB', 'US'], goal_type: 'SIGNUP', industry: 'saas', funnel_type: null,
    platform_weights: { reddit: 33, google: 33, linkedin: 34 } }
  assert.equal(await confirmCampaign(input, saved), true)
  for (const [key, stale] of Object.entries({ product_category: 'Before',
    destination_url: 'https://other.example/', markets: ['US', 'GB'], goal_type: 'PURCHASE', industry: 'general',
    funnel_type: 'trial', platform_weights: { reddit: 34, google: 33, linkedin: 33 } })) {
    assert.equal(await confirmCampaign(input, { ...saved, [key]: stale }), false, key)
  }
  assert.equal(await confirmCampaign({ destinationUrl: null, industry: '', goal: 'Awareness' },
    { ...saved, destination_url: null, industry: null, goal_type: 'SUBSCRIPTION_START' }), true)
  assert.equal(await confirmCampaign({ markets: '["Congo (DRC)", "CZ", "Czechia"]' }, { ...saved, markets: ['CD', 'CZ'] }), true)
  assert.equal(await confirmCampaign({ markets: 'UK' }, { ...saved, markets: ['UK'] }), false)
  assert.equal(await confirmCampaign({ markets: 'UK' }, { ...saved, markets: ['GB'] }), true)
  const weights = { reddit: 25, google: 75, linkedin: 0 }
  assert.equal(await confirmCampaign({ platformWeights: weights, platforms: 'google,reddit' },
    { ...saved, platform_weights: weights }), true)
  assert.equal(await confirmCampaign({ platformWeights: weights }, saved), false)
})

test('campaign budget checks preserve prior spent and daily values or apply the approved reset', async () => {
  const prior = { ...campaignRow, updated_at: approvedCampaignRevision, initial_budget: '90', remaining_budget: '75', daily_budget: '3' }
  const saved = { ...campaignRow, initial_budget: '100', remaining_budget: '85', daily_budget: '3',
    hard_limit: '100', budget_currency: 'EUR' }
  const budget = { budget: '100.00', guardrails: 0, budget_currency: 'EUR' }
  assert.equal(await confirmCampaign(budget, saved, saved, prior), true)
  assert.equal(await confirmCampaign(budget, saved), false)
  for (const [key, stale] of Object.entries({ initial_budget: '90', remaining_budget: '75', daily_budget: '4',
    hard_limit: '0', budget_currency: 'USD' })) {
    const wrong = { ...saved, [key]: stale }
    assert.equal(await confirmCampaign(budget, wrong, wrong, prior), false, key)
  }
  const reset = { ...budget, reset_spent: true, recompute_daily: true }
  const recalculated = { ...saved, remaining_budget: '100', daily_budget: '3.333333' }
  assert.equal(await confirmCampaign(reset, saved, saved, prior), false)
  assert.equal(await confirmCampaign(reset, recalculated, recalculated, prior), true)
  const created = { ...recalculated, product_category: 'Untitled Campaign', value_proposition: 'Untitled Campaign',
    status: 'DRAFT', goal_type: 'PURCHASE' }
  assert.equal(await confirmCampaign(budget, created, created, undefined, 'adgoes_campaign_create'), true)
})

test('a budget edit preserves credited balance to six decimal places unless the requester approves a reset', async () => {
  const original = { ...campaignRow, updated_at: approvedCampaignRevision, initial_budget: '90', remaining_budget: '110', daily_budget: '3' }
  const raised = { ...campaignRow, initial_budget: '100', remaining_budget: '120', daily_budget: '3' }
  assert.equal(await confirmCampaign({ budget: '100' }, raised, raised, original), true)
  const lostCredit = { ...raised, remaining_budget: '100' }
  assert.equal(await confirmCampaign({ budget: '100' }, lostCredit, lostCredit, original), false)
  const prior = { ...campaignRow, updated_at: approvedCampaignRevision, initial_budget: '900000000000.000001',
    remaining_budget: '900000000025.000003', daily_budget: '30000000000.000011' }
  const edit = { budget: '900000000010.123456', guardrails: '900000000100.654321' }
  const credited = { ...campaignRow, initial_budget: edit.budget, remaining_budget: '900000000035.123458',
    daily_budget: prior.daily_budget, hard_limit: edit.guardrails }
  const clipped = { ...credited, remaining_budget: edit.budget }
  assert.equal(await confirmCampaign(edit, credited, credited, prior), true)
  assert.equal(await confirmCampaign(edit, clipped, clipped, prior), false)
  assert.equal(await confirmCampaign({ ...edit, reset_spent: true }, clipped, clipped, prior), true)
  assert.equal(await confirmCampaign({ ...edit, reset_spent: true }, credited, credited, prior), false)
  const recomputed = { ...credited, daily_budget: '30000000000.337449' }
  assert.equal(await confirmCampaign({ ...edit, recompute_daily: true }, recomputed, recomputed, prior), true)
  const exhausted = { ...campaignRow, initial_budget: '10', remaining_budget: '0', daily_budget: '2' }
  const depleted = { ...prior, initial_budget: '50', remaining_budget: '5', daily_budget: '2' }
  assert.equal(await confirmCampaign({ budget: '10' }, exhausted, exhausted, depleted), true)
})

test('an approved estimate requires a new snapshot with matching canonical contents on both reads', async () => {
  const estimate = { scenarios: { base: 25 }, confidence: { score: 94.5, level: 'high', basis: 'Local fixture' },
    country_breakdown: [{ country: 'GB' }], assumptions: { trial: true }, is_launch_baseline: true }
  const input = { estimation_snapshot: estimate }
  const snapshot = { id: 'estimate-2', campaign_id: 'campaign', created_at: receipt.updated_at, scenarios: estimate.scenarios,
    confidence_score: 95, confidence_level: 'HIGH', source_mix: {}, country_scores: estimate.country_breakdown,
    unit_economics: {}, assumptions: { trial: true, basis: 'Local fixture', ramp_up_warning: null }, is_launch_baseline: true }
  const previous = { ...campaignRow, updated_at: approvedCampaignRevision, latest_estimation_snapshot: { ...snapshot, id: 'estimate-1' } }
  const saved = { ...campaignRow, latest_estimation_snapshot: snapshot }
  assert.equal(await confirmCampaign(input, saved, saved, previous), true)
  assert.equal(await confirmCampaign(input, saved, saved, { ...previous, updated_at: saved.updated_at }), false)
  const staleRevision = { ...saved, updated_at: approvedCampaignRevision }
  assert.equal(await confirmCampaign(input, staleRevision, staleRevision, previous), false)
  assert.equal(await confirmCampaign(input, previous, previous, previous), false)
  assert.equal(await confirmCampaign(input, saved, previous, previous), false)
  assert.equal(await confirmCampaign(input, campaignRow, saved, previous), false)
  const stale = { ...saved, latest_estimation_snapshot: { ...snapshot, confidence_score: 90 } }
  assert.equal(await confirmCampaign(input, stale, stale, previous), false)
})

test('readback checks object identity, affected fields and terminal state', async () => {
  const project = { id: 'client', name: 'Spring' }
  const confirmed = (saved: unknown) => confirmedAdvertisingEdit('adgoes_project_update',
    { projectId: 'client', name: 'Spring' }, project, async () => saved)
  assert.equal(await confirmed(project), true)
  assert.equal(await confirmed({ ...project, id: 'other' }), false)
  assert.equal(await confirmed({ ...project, name: 'Winter' }), false)
  assert.equal(await confirmed(null), false)
  const settings = { daily_budget: 15, updated_at: receipt.updated_at }
  assert.equal(await confirmedAdvertisingEdit('adgoes_settings_update', { ...args, settings: { daily_budget: 20 } },
    settings, async () => settings), false)
  const savedCampaign = { id: args.campaignId, project_id: args.projectId, initial_budget: 300,
    hard_limit: 500, updated_at: receipt.updated_at }
  assert.equal(await confirmedAdvertisingEdit('adgoes_campaign_update', { ...args, expectedUpdatedAt: approvedCampaignRevision, guardrails: 400 },
    savedCampaign, async () => savedCampaign), false)
  const row = { sourceAdId: 'source', targetingStatus: 'DRAFT', targeting: { market: 'CZ' },
    targetingUpdatedAt: receipt.updated_at }
  assert.equal(await confirmedAdvertisingEdit('adgoes_replacement_targeting_approve', args, row, async () => row), false)
  assert.equal(await confirmedAdvertisingEdit('adgoes_platform_account_disconnect', args, { disconnected: true },
    async () => [{ platform: 'META', accountId: 'acct' }]), false)
})

test('a refresh requires a fresh independent provider observation for this resource and reporting date', async () => {
  const since = Date.now() - 1000, observedAt = new Date().toISOString()
  const snapshot = { ...receipt, status: 'ACTIVE', campaign_id: 'provider-campaign', external_ad_id: 'provider-ad',
    ad_set_id: 'group', operationEvidence: { version: 1, operation: 'refresh', projectId: args.projectId,
      campaignId: args.campaignId, adId: args.adId, platform: args.platform, accountId: args.accountId,
      providerCampaignId: 'provider-campaign', externalAdId: 'provider-ad', providerGroupId: 'group',
      parentState: 'PAUSED', groupState: null, adState: null, effectiveAdState: 'PAUSED', observedAt } }
  const read = async () => snapshot
  const name = 'adgoes_deployment_refresh'
  assert.equal(await verifiedDeploymentObservation(name, args, snapshot, Date.now() + 1000, read), null)
  const fresh = await verifiedDeploymentObservation(name, args, snapshot, since, read)
  assert.equal(fresh?.providerObservation.effectiveAdState, 'PAUSED')
  assert.equal(await verifiedDeploymentObservation(name, args, snapshot, since, async () => ({
    ...snapshot, external_ad_id: 'other' })), null)
  const reportArgs = { ...args, reportDate: '2026-11-29' }
  const empty = { state: 'EMPTY', observedAt, records: [], date: reportArgs.reportDate,
    reportingDayBasis: 'ACCOUNT_LOCAL', reportingTimeZone: receipt.time_zone }
  const dated = { ...snapshot, operationEvidence: { ...snapshot.operationEvidence, report: {
    date: empty.date, state: empty.state, dayBasis: empty.reportingDayBasis, reportingTimeZone: empty.reportingTimeZone,
  } } }
  const verifyReport = (result: typeof empty) => verifiedDeploymentObservation(name, reportArgs, dated, since,
    async tool => tool === 'adgoes_deployment_get' ? dated : result)
  const pending = { ...snapshot, operationEvidence: { ...snapshot.operationEvidence, report: { date: empty.date, state: 'PENDING' } } }
  const outcome = await verifiedDeploymentObservation(name, reportArgs, pending, since, async tool => {
    assert.equal(tool, 'adgoes_deployment_get')
    return pending
  })
  assert.deepEqual(outcome, { controllerReceipt: pending, providerObservation: pending.operationEvidence,
    report: pending.operationEvidence.report, complete: false, retryable: true })
  assert.equal((await verifyReport(empty))?.complete, true)
  assert.equal(await verifyReport({ ...empty, observedAt: new Date(since).toISOString() }), null)
  assert.deepEqual(verifiedAdvertisingReport(reportArgs, snapshot, empty, since), empty)
  assert.equal(verifiedAdvertisingReport(reportArgs, snapshot, { ...empty, state: 'UNAVAILABLE' }, since), null)
  assert.equal(verifiedAdvertisingReport(reportArgs, snapshot, { ...empty, state: 'OBSERVED' }, since), null)
})

test('localized copy requires the approved block, its revision and preservation of sibling copy', async () => {
  const name = 'adgoes_campaign_copy_update'
  const before = { id: 'c', project_id: 'p', status: 'ACTIVE', updated_at: '2026-12-03T01:00:00Z',
    ad_copy: { 'fr-CA': { reddit: { title: 'Lire' } }, en: { google: { headlines: ['Read'] } } } }
  const args = { projectId: 'p', campaignId: 'c', language: 'fr-ca', expectedUpdatedAt: before.updated_at,
    platforms: { google: { headlines: ['Lire'], displayPath: ' livres ' } } }
  const savedCopy = { ...before.ad_copy, 'fr-CA': { ...before.ad_copy['fr-CA'], google: { headlines: ['Lire'], displayPath: 'livres' } } }
  const receipt = { updated_at: '2026-12-03T01:00:01Z', ad_copy: savedCopy }
  const verify = (copy: object, project = 'p') => confirmedAdvertisingEdit(name, args,
    { ...receipt, ad_copy: copy }, async () => ({ ...before, ...receipt, ad_copy: copy, project_id: project }), before)
  assert.equal(await verify(savedCopy), true)
  assert.equal(await verify(before.ad_copy), false)
  assert.equal(await verify({ 'fr-CA': savedCopy['fr-CA'] }), false)
  assert.equal(await verify(savedCopy, 'other'), false)
  assert.throws(() => normalizeAdvertisingArguments({ ...args, expectedUpdatedAt: null }, name))
})

test('campaign details confirm a cover removal and preserve the independent brief', async () => {
  const name = 'adgoes_campaign_details_update'
  const before = { id: 'c', project_id: 'p', status: 'ACTIVE', updated_at: '2026-12-03T01:00:00Z',
    product_category: 'Books', value_proposition: 'A separate brief', imageAssetId: 'previous' }
  const args = { projectId: 'p', campaignId: 'c', expectedUpdatedAt: before.updated_at, imageAssetId: null,
    name: ' Winter ', intent_tags: ['#books', 'books'] }
  const saved = { ...before, updated_at: '2026-12-03T01:00:01Z', imageAssetId: null, product_category: 'Winter', intent_tags: ['books'] }
  const verify = (row: typeof saved) => confirmedAdvertisingEdit(name, args, row, async () => row, before)
  assert.equal(await verify(saved), true)
  assert.equal(await verify({ ...saved, value_proposition: 'Winter' }), false)
  assert.equal(await verify({ ...saved, updated_at: before.updated_at }), false)
  const handoff = { projectId: 'p', mode: 'human_upload' }
  assert.deepEqual(normalizeAdvertisingArguments(handoff, 'adgoes_asset_upload_begin'), handoff)
  assert.throws(() => normalizeAdvertisingArguments({ ...handoff, name: 'file' }, 'adgoes_asset_upload_begin'))
})
