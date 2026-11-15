import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  WEBSITE_CHAT_DEFAULT_WELCOME,
  WebsiteChatAppearanceSchema,
  WebsiteChatDomainSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  WebsiteChatPublicConfigSchema,
  WebsiteChatStartInputSchema,
  WebsiteChatWidgetPatchSchema,
} from '../website-chat.js'

describe('website chat contract', () => {
  it('fills a new widget from its defaults', () => {
    const appearance = WebsiteChatAppearanceSchema.parse({})
    assert.equal(appearance.position, 'bottom-right')
    assert.equal(appearance.shape, 'circle')
    assert.deepEqual(appearance.icon, { kind: 'mark', name: 'chat' })
    assert.equal(appearance.accent, '#0266fa')
    assert.deepEqual(appearance.devices, ['mobile', 'tablet', 'desktop'])
    const intake = WebsiteChatIntakeSchema.parse({})
    assert.equal(intake.email, 'optional')
    assert.equal(intake.consent.required, false)
    const limits = WebsiteChatLimitsSchema.parse({})
    assert.deepEqual(limits.allowedDomains, [])
    assert.equal(limits.autoRepliesPerDay, 200)
  })

  it('stores a colour in one spelling', () => {
    assert.ok(WebsiteChatAppearanceSchema.safeParse({ accent: '#FF2E8B' }).success === false)
    assert.ok(WebsiteChatAppearanceSchema.safeParse({ accent: '#ff2e8b' }).success)
    assert.ok(WebsiteChatAppearanceSchema.safeParse({ accent: 'red' }).success === false)
  })

  it('keeps device choices in stored and public appearances, including hiding everywhere', () => {
    for (const devices of [[], ['mobile'], ['tablet', 'desktop']]) {
      const patch = WebsiteChatWidgetPatchSchema.parse({ revision: 1, appearance: { devices } })
      assert.deepEqual(patch.appearance, { devices }, 'a partial edit changes only the chosen setting')
      const publicConfig = WebsiteChatPublicConfigSchema.parse({
        key: 'wc_x', appearance: patch.appearance, intake: {},
        responder: { displayName: 'Nessie', agent: null }, availability: 'live',
      })
      assert.deepEqual(publicConfig.appearance.devices, devices)
    }
    assert.equal(WebsiteChatAppearanceSchema.safeParse({ devices: ['watch'] }).success, false)
  })

  it('takes hostnames, with a leading wildcard, and nothing else', () => {
    for (const domain of ['nessie.works', 'www.nessie.works', '*.nessie.works', 'localhost', 'Shop.Example.COM']) {
      assert.ok(WebsiteChatDomainSchema.safeParse(domain).success, domain)
    }
    assert.equal(WebsiteChatDomainSchema.parse('Shop.Example.COM'), 'shop.example.com')
    for (const value of ['https://nessie.works', 'nessie.works/path', 'nessie', 'a b.com', '*.', '.com', '']) {
      assert.equal(WebsiteChatDomainSchema.safeParse(value).success, false, value)
    }
  })

  it('links the terms to a web address only', () => {
    assert.ok(WebsiteChatIntakeSchema.safeParse({ consent: { required: true, text: 'Agree?', url: 'https://x.test/terms' } }).success)
    assert.equal(WebsiteChatIntakeSchema.safeParse({ consent: { required: true, text: 'Agree?', url: 'javascript:alert(1)' } }).success, false)
    assert.equal(WebsiteChatIntakeSchema.safeParse({ consent: { required: true, text: 'Agree?', url: 'data:text/html,hi' } }).success, false)
  })

  it('refuses a patch that names what it does not own', () => {
    assert.ok(WebsiteChatWidgetPatchSchema.safeParse({ revision: 3, appearance: { accent: '#ff2e8b' } }).success)
    assert.ok(WebsiteChatWidgetPatchSchema.safeParse({ revision: 3, answerSources: [{ spaceId: 'x' }] }).success === false)
    assert.ok(WebsiteChatWidgetPatchSchema.safeParse({ revision: 3, key: 'wc_new' }).success === false)
    assert.ok(WebsiteChatWidgetPatchSchema.safeParse({ appearance: {} }).success === false)
  })

  it('bounds what a visitor may send', () => {
    const start = {
      visitorId: 'v_0123456789', pageUrl: 'https://nessie.works/', language: 'en-GB', message: 'Hi!',
    }
    assert.ok(WebsiteChatStartInputSchema.safeParse(start).success)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, message: 'x'.repeat(2001) }).success, false)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, email: 'not-an-email' }).success, false)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, extra: true }).success, false)
    // The sentence shown beside the tick box travels with the agreement, within the sentence's own bound.
    assert.ok(WebsiteChatStartInputSchema.safeParse({
      ...start, consentAcceptedAt: '2026-10-19T09:00:00.000Z', consentText: 'I agree to the terms.',
    }).success)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, consentText: 'x'.repeat(301) }).success, false)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, consentText: '   ' }).success, false)
  })

  it('keeps the public config free of the team’s own facts', () => {
    const config = WebsiteChatPublicConfigSchema.parse({
      key: 'wc_x', appearance: {}, intake: {},
      responder: { displayName: 'Nessie', agent: null }, availability: 'live',
    })
    assert.equal(config.appearance.welcome, WEBSITE_CHAT_DEFAULT_WELCOME)
    assert.equal('limits' in config, false)
    assert.equal(WebsiteChatPublicConfigSchema.safeParse({
      key: 'wc_x', appearance: {}, intake: {}, responder: { displayName: 'Nessie', agent: null },
      availability: 'live', limits: {},
    }).success, false)
  })

  it('allows translated public greetings to expand without changing the authored source limit', () => {
    assert.equal(WebsiteChatAppearanceSchema.safeParse({ welcome: 'x'.repeat(301) }).success, false)
    assert.equal(WebsiteChatPublicConfigSchema.safeParse({
      key: 'wc_x', appearance: { welcome: 'x'.repeat(301) }, intake: {},
      responder: { displayName: 'Nessie', agent: null }, availability: 'live',
    }).success, true)
    assert.equal(WebsiteChatPublicConfigSchema.safeParse({
      key: 'wc_x', appearance: { welcome: 'x'.repeat(12_001) }, intake: {},
      responder: { displayName: 'Nessie', agent: null }, availability: 'live',
    }).success, false)
    const trimmed = WebsiteChatPublicConfigSchema.parse({
      key: 'wc_x', appearance: { welcome: '  translated greeting  ' }, intake: {},
      responder: { displayName: 'Nessie', agent: null }, availability: 'live',
    })
    assert.equal(trimmed.appearance.welcome, 'translated greeting')
  })
})
