import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { receiveAppleMessage } from '../src/services/comms/apple-business-events.js'
import { withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('replayed and reordered Apple events preserve the latest close and the exact customer', () =>
  withFixture(async ({ prisma, organizationId, teamId }) => {
    const businessId = randomUUID()
    const account = { organizationId, teamId, businessId, label: 'Demo', host: 'demo.api.infobip.com',
      apiKey: 'fixture', webhookPassword: 'fixture' }
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, provider: 'apple_business',
      externalAccountId: businessId, status: 'active', audience: 'team', label: 'Demo', address: businessId } })
    const inbound = { sender: 'urn:mbid:CustomerABC=', to: businessId, integrationType: 'APPLE_BC' as const,
      messageId: randomUUID(), receivedAt: new Date(1000), message: { type: 'TEXT', text: 'Hello' } }
    await Promise.all([receiveAppleMessage(prisma, account, inbound), receiveAppleMessage(prisma, account, inbound)])
    const stream = await prisma.commsStream.findFirstOrThrow({ where: { endpointId: endpoint.id } })
    assert.equal(stream.customerAddress, inbound.sender)
    assert.equal(await prisma.commsMessage.count({ where: { streamId: stream.id } }), 1)
    const close = { ...inbound, messageId: randomUUID(), receivedAt: new Date(3000), message: { type: 'CLOSE_CONVERSATION' } }
    await receiveAppleMessage(prisma, account, close)
    await receiveAppleMessage(prisma, account, { ...inbound, messageId: randomUUID(), receivedAt: new Date(2000) })
    const read = () => prisma.commsStream.findUniqueOrThrow({ where: { id: stream.id } })
    assert.deepEqual((await read()).appleClosedAt, close.receivedAt)
    await receiveAppleMessage(prisma, account, { ...inbound, messageId: randomUUID(), receivedAt: new Date(4000) })
    await receiveAppleMessage(prisma, account, close)
    assert.equal((await read()).appleClosedAt, null)
  }))
