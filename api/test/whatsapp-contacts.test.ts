import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { CommsContactDetailSchema } from '@nessie/schemas'
import { contactsApp, seedContacts, stubCrm } from './comms-contacts-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('WhatsApp contact tests require DATABASE_URL')
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

test('a username-only contact never supplies a telephone number or a CRM phone lookup', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const api = contactsApp(prisma, seed, crm)
  try {
    await seed.authority(seed.teamA, 'hubspot')
    const identity = await seed.hear(seed.endpoints.chat,
      { provider: 'whatsapp', waId: 'US.ABC447700900099', profileName: null })
    const response = await api.get(`/api/comms/contacts/${identity.contactId}`)
    assert.equal(response.statusCode, 200, response.body)
    const detail = CommsContactDetailSchema.parse(response.json().data)
    assert.equal(detail.status, 'ready')
    if (detail.status !== 'ready') throw new Error('Expected an unmerged contact')
    assert.equal(detail.contact.phone, null)
    assert.equal(detail.contact.identities[0]?.senderKey, 'US.ABC447700900099')
    assert.equal(crm.calls.some(call => call.method === 'findByIdentity'), false)
    const list = await api.get('/api/comms/contacts?view=unlinked')
    assert.equal(list.statusCode, 200, list.body)
    assert.equal(list.body.includes('"phone":"US.ABC447700900099"'), false)
    assert.equal(list.body.includes('"senderKey":"US.ABC447700900099"'), true, list.body)
  } finally { await api.app.close(); await seed.cleanup() }
})
