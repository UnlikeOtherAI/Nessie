import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  classifyWebPage,
  createWebMixpanelClient,
  getWebViewportBucket,
} from '../src/lib/mixpanel-analytics'

describe('public website Mixpanel analytics adapter', () => {
  test('classifies canonical website paths into closed enums without leaking slugs or queries', () => {
    assert.equal(classifyWebPage('/'), 'home')
    assert.equal(classifyWebPage('/docs'), 'docs_home')
    assert.equal(classifyWebPage('/docs/first-team'), 'docs_tutorial')
    assert.equal(classifyWebPage('/docs/your-settings?ref=secret#usage'), 'docs_guide')
    assert.equal(classifyWebPage('/crm'), 'solutions')
    assert.equal(classifyWebPage('/industries/legal'), 'industries')
    assert.equal(classifyWebPage('/download'), 'download')
    assert.equal(classifyWebPage('/pricing'), 'pricing')
    assert.equal(classifyWebPage('/security'), 'security')
    assert.equal(classifyWebPage('/eu'), 'security')
    assert.equal(classifyWebPage('/privacy'), 'privacy')
    assert.equal(classifyWebPage('/terms'), 'terms')
    assert.equal(classifyWebPage('/licence'), 'licence')
    assert.equal(classifyWebPage('/contact'), 'contact')
    assert.equal(classifyWebPage('/support'), 'support')
    assert.equal(classifyWebPage('/unknown/private-token'), 'other')
    assert.equal(classifyWebPage(null), 'other')

    assert.equal(classifyWebPage('/', 'family'), 'family_home')
    assert.equal(classifyWebPage('/privacy', 'family'), 'family_page')
  })

  test('buckets viewport widths coarsely', () => {
    assert.equal(getWebViewportBucket(390), 'mobile')
    assert.equal(getWebViewportBucket(768), 'tablet')
    assert.equal(getWebViewportBucket(1440), 'desktop')
  })

  test('disabled by default and gated by explicit cookie consent when configured', () => {
    const disabled = createWebMixpanelClient({})
    assert.equal(disabled.isConfigured(), false)
    assert.equal(disabled.isEnabled(), false)

    let consented = false
    const configured = createWebMixpanelClient(
      { VITE_MIXPANEL_ENABLED: 'true', VITE_MIXPANEL_TOKEN: 'web_tok' },
      () => consented,
    )
    assert.equal(configured.isConfigured(), true)
    assert.equal(configured.getRegion(), 'eu')
    assert.equal(configured.getEndpoint(), 'https://api-eu.mixpanel.com/track?ip=0')
    assert.equal(configured.isEnabled(), false)

    consented = true
    assert.equal(configured.isEnabled(), true)

    configured.setOptOut(true)
    assert.equal(configured.isEnabled(), false)
  })
})
