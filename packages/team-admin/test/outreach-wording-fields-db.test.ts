import assert from 'node:assert/strict'
import test from 'node:test'

import { prepareOutreachRenderings } from '../src/outreach/render.js'
import { outreachFixture } from './outreach-fixture.js'

test('required fields follow each selected language, including regional fallback', async (t) => {
  const f = await outreachFixture(t)
  const template = await f.prisma.messageTemplate.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, name: 'Language fields', nameKey: 'language fields', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [{ key: 'coupon', source: 'custom', label: 'Coupon' }], variants: { create: [
      { channel: 'email', language: 'en', subject: 'Hello', body: 'Hi {{first_name}}', approvalState: 'not_required' },
      { channel: 'email', language: 'fr', subject: 'Bonjour {{coupon}}', body: 'Bonjour {{first_name}} {{coupon}}',
        approvalState: 'not_required' },
    ] } } })
  for (const [address, language] of [['english@example.test', 'en-GB'], ['french@example.test', 'fr']] as const) {
    const contact = await f.prisma.commsContact.create({ data: { organizationId: f.organization.id,
      teamId: f.team.id, languagePolicy: { create: { languages: [language], preferredLanguage: language } } } })
    await f.prisma.commsContactIdentity.create({ data: { contactId: contact.id, firstSeenAt: new Date(),
      lastSeenAt: new Date(), organizationId: f.organization.id, provider: 'email', senderKey: address,
      teamId: f.team.id } })
  }
  const batch = await f.readyBatch({ endpointId: f.email.id, templateId: template.id, sourceLanguage: 'en',
    translate: true, audience: { kind: 'addresses', items: [
      { name: 'Alex', to: 'english@example.test' }, { name: 'Amélie', to: 'french@example.test' },
    ] } })
  assert.equal(batch.recipientCount, 1)
  assert.equal((batch.audienceProgress as { skipped: { missingField: number } }).skipped.missingField, 1)
  const recipients = await f.prisma.outreachRecipient.findMany({ where: { batchId: batch.id } })
  assert.equal(recipients[0]?.address, 'english@example.test')
  const rendered = await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {})
  assert.equal(rendered.renderings[0]?.body, 'Hi {{first_name}}')
})

test('unapproved WhatsApp revisions cannot add required fields to the approved wording', async (t) => {
  const f = await outreachFixture(t)
  const endpoint = await f.prisma.commsEndpoint.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, provider: 'whatsapp', status: 'active', address: '+447700900999', label: 'WhatsApp',
    externalAccountId: 'fixture' } })
  const template = await f.prisma.messageTemplate.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, name: 'Approved wording', nameKey: 'approved wording', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [{ key: 'coupon', source: 'custom', label: 'Coupon' }], variants: { create: [
      { channel: 'whatsapp', language: 'en', revision: 1, body: 'Hi {{first_name}}', approvalState: 'approved',
        providerTemplateId: 'approved-v1', providerCategory: 'utility', parameterOrder: ['first_name'] },
      { channel: 'whatsapp', language: 'en', revision: 2, body: 'Hi {{coupon}}', approvalState: 'submitted' },
    ] } } })
  const batch = await f.readyBatch({ endpointId: endpoint.id, templateId: template.id,
    audience: { kind: 'addresses', items: [{ name: 'Alex', to: '+447700900001' }] } })
  assert.equal(batch.recipientCount, 1)
  const rendered = await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {})
  assert.equal(rendered.renderings[0]?.body, 'Hi {{first_name}}')
})
