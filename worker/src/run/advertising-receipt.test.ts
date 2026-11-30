import assert from 'node:assert/strict'
import test from 'node:test'
import { publicAdvertisingAssetResult, containsPrivateAssetTransfer, publicAdvertisingCreative } from './advertising-assets.js'
import { advertisingCreativeReview } from './advertising-review.js'
import { advertisingReceiptMatches, confirmedAdvertisingDeployment } from './advertising-receipt.js'

const receipt = { variant_id: 'ad', account_id: 'acct', platform: 'META', status: 'PAUSED', billing_days: 3,
  start_at: '2026-03-27T19:00:00Z', end_at: '2026-03-29T20:00:00Z', updated_at: '2026-03-25T10:00:00Z',
  currency: 'EUR', time_zone: 'Europe/Prague', daily_budget: '10.25', maximum_amount: '30.75' }
const args = { projectId: 'client', campaignId: 'campaign', adId: 'ad', accountId: 'acct', platform: 'meta',
  expectedCurrency: 'EUR', expectedTimeZone: 'Europe/Prague', expectedStartAt: receipt.start_at, expectedEndAt: receipt.end_at,
  expectedUpdatedAt: receipt.updated_at, expectedMaximumAmount: 30.75, status: 'ACTIVE', expectedDailyBudget: 10.25 }

test('activation seals the stored maximum and daily rate; a changed rate seals the proposed maximum across UTC billing days', () => {
  const activate = 'adgoes_deployment_set_status', update = 'adgoes_deployment_update_budget'
  assert.equal(advertisingReceiptMatches(activate, args, receipt), true)
  assert.equal(advertisingReceiptMatches(update, { ...args, dailyBudget: 13.25, expectedMaximumAmount: 39.75 }, receipt), true)
  assert.equal(advertisingReceiptMatches(update, { ...args, dailyBudget: 13.25 }, receipt), false)
  for (const changed of [{ billing_days: 2 }, { updated_at: receipt.end_at }, { start_at: receipt.updated_at },
    { end_at: receipt.start_at }, { currency: 'USD' }, { time_zone: 'UTC' }, { account_id: 'different' },
    { platform: 'GOOGLE' }, { daily_budget: '13.25' }, { maximum_amount: '30.74' }, { variant_id: 'other' }]) {
    assert.equal(advertisingReceiptMatches(activate, args, { ...receipt, ...changed }), false)
  }
})

test('partial and failed provider receipts never confirm a deployment write', () => {
  for (const status of ['CREATING', 'ACTIVATING', 'PAUSING', 'UPDATING_BUDGET', 'NEEDS_RECONCILIATION', 'REJECTED', 'unknown']) {
    assert.equal(confirmedAdvertisingDeployment('adgoes_deployment_refresh', args, JSON.stringify({ ...receipt, status })), false)
  }
  assert.equal(confirmedAdvertisingDeployment('adgoes_deployment_set_status', args, JSON.stringify(receipt)), false)
  assert.equal(confirmedAdvertisingDeployment('adgoes_deploy_paused_ad', args, JSON.stringify(receipt)), true)
})

test('paused deployment binds the saved ad revision, effective market targeting, asset and schedule ceiling', () => {
  const name = 'adgoes_deploy_paused_ad'
  const deploy = { ...args, startAt: receipt.start_at, endAt: receipt.end_at, dailyBudget: 2.50,
    expectedAdUpdatedAt: receipt.updated_at, expectedTargetingUpdatedAt: receipt.updated_at }
  const ad = { id: 'ad', status: 'APPROVED', platform: 'META', country_code: 'CZ', language: 'cs', updatedAt: receipt.updated_at,
    headlines: ['Spring'], image_url: 'https://assets.example/one.jpg', effectiveTargeting: { country: 'CZ' },
    targetingStatus: 'APPROVED', targetingUpdatedAt: receipt.updated_at }
  const review = advertisingCreativeReview(name, deploy, ad)
  assert.ok(review)
  assert.equal(review.advertisingMaximum, 7.5)
  assert.equal(review.advertisingStatus, 'PAUSED')
  assert.equal((review.advertisingCreative as Record<string, unknown>).image_url, ad.image_url)
  assert.deepEqual(review.advertisingTargeting, { revision: receipt.updated_at, criteria: ad.effectiveTargeting })
  for (const change of [{ id: 'other' }, { targetingStatus: 'DRAFT' }, { status: 'REJECTED' },
    { platform: 'AMAZON' }, { updatedAt: receipt.start_at }, { targetingUpdatedAt: receipt.start_at }]) {
    assert.equal(advertisingCreativeReview(name, deploy, { ...ad, ...change }), null)
  }
  const amazon = { ...ad, platform: 'AMAZON', effectiveTargeting: { amazon: { productIdType: 'ASIN', productId: 'B123456789',
    bid: 0.75, target: { kind: 'product', asin: 'B987654321' } } } }
  assert.deepEqual(advertisingCreativeReview(name, { ...deploy, platform: 'amazon' }, amazon)?.advertisingTargeting,
    { revision: receipt.updated_at, criteria: amazon.effectiveTargeting })
  assert.equal(advertisingCreativeReview(name, { ...deploy, platform: 'amazon' }, { ...amazon, effectiveTargeting: {} }), null)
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
