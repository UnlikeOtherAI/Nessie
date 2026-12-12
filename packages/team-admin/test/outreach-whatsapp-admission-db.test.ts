import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { admitOutreachBatch } from '../src/outreach/admission.js'
import { prepareOutreachRenderings, outreachWhatsAppRenderingsCurrent } from '../src/outreach/render.js'
import { loadOutreachBatch } from '../src/outreach/rows.js'
import { outreachFixture } from './outreach-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const reviewedWhatsApp = async (t: TestContext) => {
  const f = await outreachFixture(t)
  const endpoint = await f.prisma.commsEndpoint.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, provider: 'whatsapp', status: 'active', address: '+447700900999', label: 'WhatsApp',
    externalAccountId: randomUUID() } })
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: f.user.id,
    grantedByUserId: f.user.id, role: 'manager' } })
  const template = await f.prisma.messageTemplate.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, name: 'Table ready', nameKey: 'table ready', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [], variants: { create: { channel: 'whatsapp', language: 'en', revision: 1,
      body: 'Hi {{first_name}}, your table is ready.', approvalState: 'approved',
      providerTemplateId: 'business/template-v1', providerCategory: 'utility', parameterOrder: ['first_name'] } } },
  include: { variants: true } })
  const batch = await f.readyBatch({ endpointId: endpoint.id, templateId: template.id, body: undefined,
    audience: { kind: 'addresses', items: [{ to: '+447700900001', name: 'Eva' }] } })
  await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {})
  return { ...f, batch, template, variant: template.variants[0]! }
}

dbTest('a reviewed WhatsApp revision paused by the provider cannot be admitted', async (t) => {
  const f = await reviewedWhatsApp(t)
  await f.prisma.messageTemplateVariant.update({ where: { id: f.variant.id }, data: { approvalState: 'paused' } })
  const batch = await loadOutreachBatch(f.prisma, f.scope, f.batch.id)
  assert.equal(await outreachWhatsAppRenderingsCurrent(f.prisma, batch), false)
  await assert.rejects(admitOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext,
    batchId: batch.id, expectedRevision: batch.revision }, new Date(), { capture: f.capture }),
  { code: 'OUTREACH_RENDERING_STALE' })
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
})

dbTest('a newer approved WhatsApp revision never replaces the exact wording already reviewed', async (t) => {
  const f = await reviewedWhatsApp(t)
  await f.prisma.messageTemplateVariant.create({ data: { templateId: f.template.id, channel: 'whatsapp',
    language: 'en', revision: 2, body: 'Different new wording', approvalState: 'approved',
    providerTemplateId: 'business/template-v2', providerCategory: 'utility', parameterOrder: [] } })
  const batch = await loadOutreachBatch(f.prisma, f.scope, f.batch.id)
  assert.equal(await outreachWhatsAppRenderingsCurrent(f.prisma, batch), true)
  await admitOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext, batchId: batch.id,
    expectedRevision: batch.revision }, new Date(), { capture: f.capture })
  const frozen = await loadOutreachBatch(f.prisma, f.scope, batch.id)
  assert.equal(frozen.renderings[0]?.variantId, f.variant.id)
  assert.equal(frozen.renderings[0]?.body, f.variant.body)
})
