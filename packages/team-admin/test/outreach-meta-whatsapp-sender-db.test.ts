import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { outreachSenderUsable } from '../src/outreach/authority.js'
import { createOutreachBatch } from '../src/outreach/batch.js'
import { outreachFixture } from './outreach-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// docs/plans/2026-11-21-clients-channel-audience.md → "WhatsApp Business": Meta Cloud API numbers are one-to-one.
dbTest('a WhatsApp number connected through Meta is never a batch sender, while a template sender still is', async (t) => {
  const f = await outreachFixture(t)
  const whatsApp = (meta: boolean) => {
    const phoneId = randomUUID()
    return f.prisma.commsEndpoint.create({ data: { organizationId: f.organization.id,
      teamId: f.team.id, provider: 'whatsapp', status: 'active', address: meta ? '+447700900901' : '+447700900902',
      label: meta ? 'Front desk WhatsApp' : 'Template sender', externalAccountId: randomUUID(),
      ...(meta ? { audience: 'team' as const, whatsappPhoneId: phoneId, whatsappConnection: {
        businessId: '200303', phoneId, tokenCiphertext: null, subscribedAt: new Date().toISOString(),
        setupClaimId: null, setupRetryAt: null } } : {}),
      grants: { create: { userId: f.user.id, grantedByUserId: f.user.id, role: 'manager' } } } })
  }
  const direct = await whatsApp(true)
  const sender = await whatsApp(false)
  const template = await f.prisma.messageTemplate.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, name: 'Table ready', nameKey: 'table ready', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [] } })
  const input = { name: 'Table ready', purpose: 'service' as const, templateId: template.id,
    audience: { kind: 'addresses' as const, items: [{ to: '+447700900001', name: 'Eva' }] } }

  await assert.rejects(createOutreachBatch(f.prisma, f.scope, { ...input, endpointId: direct.id }, { status: 'draft' }),
    { code: 'OUTREACH_CHANNEL_UNSUPPORTED' })
  await assert.rejects(outreachSenderUsable(f.prisma, f.scope, direct.id), { code: 'OUTREACH_SENDER_UNAVAILABLE' })
  assert.equal(await f.prisma.outreachBatch.count({ where: { endpointId: direct.id } }), 0)

  const batch = await createOutreachBatch(f.prisma, f.scope, { ...input, endpointId: sender.id }, { status: 'draft' })
  assert.equal(batch.endpointId, sender.id)
  assert.equal((await outreachSenderUsable(f.prisma, f.scope, sender.id)).id, sender.id)
})
