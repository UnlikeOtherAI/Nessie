import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  WebsiteChatAppearanceSchema,
  WebsiteChatDomainSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  WebsiteChatPublicConfigSchema,
  WebsiteChatStartInputSchema,
  WebsiteChatWidgetPatchSchema,
  WebsiteChatWidgetSchema,
} from '../website-chat.js'

describe('website chat contract', () => {
  it('fills a new widget from its defaults', () => {
    const appearance = WebsiteChatAppearanceSchema.parse({})
    assert.equal(appearance.position, 'bottom-right')
    assert.equal(appearance.shape, 'circle')
    assert.deepEqual(appearance.icon, { kind: 'mark', name: 'chat' })
    assert.equal(appearance.accent, '#0266fa')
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

  it('retains stable CRM attribution with unavailable current labels', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const widget = WebsiteChatWidgetSchema.parse({ endpointId: id, label: 'Website', teamName: null,
      supportAgent: null, crmIdentity: { userId: id, name: null }, key: 'wc_fixture',
      scriptUrl: 'https://api.example.test/api/widget/v1/chat.js', appearance: {}, intake: {}, limits: {},
      seen: { lastSeenAt: null, lastOrigin: null, refused: null }, revision: 0 })
    assert.deepEqual(widget.crmIdentity, { userId: id, name: null })
    assert.equal(WebsiteChatPublicConfigSchema.parse({ key: widget.key, appearance: {}, intake: {},
      responder: { teamName: null, agent: null }, availability: 'leave_message' }).responder.teamName, null)
  })

  it('bounds what a visitor may send', () => {
    const start = {
      visitorId: 'v_0123456789', pageUrl: 'https://nessie.works/', language: 'en-GB', message: 'Hi!',
    }
    assert.ok(WebsiteChatStartInputSchema.safeParse(start).success)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, message: 'x'.repeat(2001) }).success, false)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, email: 'not-an-email' }).success, false)
    assert.equal(WebsiteChatStartInputSchema.safeParse({ ...start, extra: true }).success, false)
  })

  it('keeps the public config free of the team’s own facts', () => {
    const config = WebsiteChatPublicConfigSchema.parse({
      key: 'wc_x', appearance: {}, intake: {},
      responder: { teamName: 'Nessie', agent: null }, availability: 'live',
    })
    assert.equal('limits' in config, false)
    assert.equal(WebsiteChatPublicConfigSchema.safeParse({
      key: 'wc_x', appearance: {}, intake: {}, responder: { teamName: 'Nessie', agent: null },
      availability: 'live', limits: {},
    }).success, false)
  })
})
