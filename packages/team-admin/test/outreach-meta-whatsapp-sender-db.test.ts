import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { outreachSenderUsable } from '../src/outreach/authority.js'
import { createOutreachBatch } from '../src/outreach/batch.js'
import { outreachFixture } from './outreach-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// docs/plans/2026-11-21-clients-channel-audience.md → "WhatsApp Business": Meta Cloud API numbers are one-to-one.
dbTest('no new batch goes out by WhatsApp; a template sender still serves stored ones, a Meta number never', async (t) => {
  const f = await outreachFixture(t)
  const whatsApp = (meta: boolean) => f.prisma.commsEndpoint.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, provider: 'whatsapp', status: 'active', address: meta ? '+447700900901' : '+447700900902',
    label: meta ? 'Front desk WhatsApp' : 'Template sender', externalAccountId: randomUUID(),
    ...(meta ? { audience: 'team' as const, whatsAppConnection: { create: { businessId: '200303', phoneId: randomUUID(),
      subscribedAt: new Date() } } } : {}),
    grants: { create: { userId: f.user.id, grantedByUserId: f.user.id, role: 'manager' } } } })
  const direct = await whatsApp(true)
  const sender = await whatsApp(false)
  const template = await f.prisma.messageTemplate.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, name: 'Table ready', nameKey: 'table ready', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [] } })
  const input = { name: 'Table ready', purpose: 'service' as const, templateId: template.id,
    audience: { kind: 'addresses' as const, items: [{ to: '+447700900001', name: 'Eva' }] } }

  // A person's draft and an agent's proposal are refused alike.
  for (const endpointId of [direct.id, sender.id]) {
    for (const origin of [{ status: 'draft' as const },
      { status: 'proposed' as const, proposedByAgentId: randomUUID(), proposedInRunId: null }]) {
      await assert.rejects(createOutreachBatch(f.prisma, f.scope, { ...input, endpointId }, origin),
        { code: 'OUTREACH_CHANNEL_UNSUPPORTED' })
    }
  }
  assert.equal(await f.prisma.outreachBatch.count({ where: { organizationId: f.organization.id } }), 0)

  await assert.rejects(outreachSenderUsable(f.prisma, f.scope, direct.id), { code: 'OUTREACH_SENDER_UNAVAILABLE' })
  assert.equal((await outreachSenderUsable(f.prisma, f.scope, sender.id)).id, sender.id)
})
