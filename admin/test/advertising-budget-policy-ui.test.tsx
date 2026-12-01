import assert from 'node:assert/strict'
import test from 'node:test'
import { advertisingBudgetSource } from '@nessie/schemas'
import { JSDOM } from 'jsdom'
import { renderToStaticMarkup } from 'react-dom/server'
import { AdvertisingApprovalTerms } from '../src/components/features/channels/AdvertisingApprovalTerms.js'

test('native budget cards link only the official policy for the approved account platform', () => {
  for (const platform of ['amazon', 'microsoft'] as const) {
    const policyId = platform === 'amazon' ? 'AMAZON_SP_DAILY_V1' : 'MICROSOFT_SEARCH_DAILY_STANDARD_V1'
    const sourceUrl = advertisingBudgetSource[platform]
    const render = (overrides: Record<string, unknown>) => {
      const terms = { platform, policyId, sourceUrl, currency: 'USD', verifiedBillingPeriodLimit: null,
        overdelivery: { maximumAdditionalPercent: 25 }, ...overrides }
      const context = { advertisingPlatform: platform, advertisingBudgetTerms: terms, advertisingAccount: 'store-27',
        advertisingCurrency: 'USD', advertisingDailyBudget: 5, advertisingReservation: 5,
        advertisingEnd: '2026-11-02T05:00:00Z', advertisingDeliveryDates: '2026-11-01 – 2026-11-01 (America/New_York)' }
      return new JSDOM(renderToStaticMarkup(<AdvertisingApprovalTerms context={context} />)).window.document
    }
    const card = render({})
    const link = card.querySelector('a')
    assert.equal(link?.href, sourceUrl)
    assert.equal(link?.target, '_blank')
    assert.equal(link?.textContent, platform === 'amazon' ? 'Amazon Ads daily budget policy' : 'Microsoft Advertising budget policy')
    assert.match(card.body.textContent ?? '', /local reservation/)
    assert.match(card.body.textContent ?? '', /store-27/)
    assert.match(card.body.textContent ?? '', /End \(exclusive\)/)
    assert.match(card.body.textContent ?? '', /2026-11-01 – 2026-11-01 \(America\/New_York\)/)
    for (const changed of [{ sourceUrl: sourceUrl + '#other' }, { sourceUrl: 'https://example.org/' }, { policyId: 'other' },
      { sourceUrl: 'javascript:void(0)' }, { platform: platform === 'amazon' ? 'microsoft' : 'amazon' }]) {
      assert.equal(render(changed).querySelector('a'), null)
    }
  }
})
