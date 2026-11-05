import assert from 'node:assert/strict'

import type { CommsServiceFields } from '@nessie/schemas'

import { websiteChatOffersServices } from '../../src/control/clients-service-offer.js'
import { loadClientsKickoffFacts } from '../../src/control/clients-reply-kickoff.js'
import { runClientsReadTool } from '../../src/run/pa-tools/clients-tools.js'
import {
  CLIENTS_SERVICE_UNKNOWN,
  runClientsServiceRequestTool,
  runClientsServicesTool,
} from '../../src/run/pa-tools/clients-service-request.js'
import { runDatabaseTest } from './support.js'
import { VISITOR_TEXT, withWebsiteChat, type WebsiteChatFixture } from './website-chat-fixture.js'

/*
 * A website visitor is anonymous, so a website chat offers only services that
 * key on nobody (docs/standards/clients-services.md → "The customer run"): the
 * two service tools reach a visitor's wake only when the widget's channel has
 * one, the kickoff and `clients_services` name only those, and a service keyed
 * on the sender is refused as if it did not exist.
 */

const FIELDS: CommsServiceFields = [{ name: 'Titul', type: 'text', maxLength: 120, required: true }]

const addService = (fixture: WebsiteChatFixture, name: string, identity: 'sender' | 'none') =>
  fixture.prisma.commsEndpointService.create({ data: {
    organizationId: fixture.organizationId, teamId: fixture.teamId, endpointId: fixture.endpointId, name,
    procedure: 'Search the shop for the title and say whether it is in stock.', fields: FIELDS,
    capability: { kind: 'team_browser', origins: ['https://shop.example.com'] }, effect: 'read', identity,
    approval: 'automatic', limits: { perCustomerPerDay: 5, perEndpointPerHour: 20 }, grantedByUserId: fixture.managerId,
  }, select: { id: true } })

const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

runDatabaseTest('a website chat offers only services that key on nobody, and refuses one keyed on the sender', async () => {
  await withWebsiteChat(async (fixture) => {
    const { prisma } = fixture
    const visit = await fixture.visitorWrites(VISITOR_TEXT.misspelled)
    assert.deepEqual(await fixture.wake(visit), { kind: 'started' })
    await prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
    try {
      const order = await addService(fixture, 'Stav objednávky', 'sender')
      assert.equal(await websiteChatOffersServices(prisma, visit.conversationId), false,
        'a service keyed on the sender never reaches a visitor')
      const stock = await addService(fixture, 'Je skladem?', 'none')
      assert.equal(await websiteChatOffersServices(prisma, visit.conversationId), true)

      const facts = await loadClientsKickoffFacts(prisma, { conversationId: visit.conversationId,
        agentId: fixture.agentId })
      assert.deepEqual(facts?.services, [{ name: 'Je skladem?', approval: 'automatic' }])

      const context = fixture.toolContext({ answerSpaceIds: [fixture.spaces.help],
        conversationId: visit.conversationId })
      const listed = (await runClientsServicesTool(context, {})).outputPreview
      assert.ok(listed.includes(stock.id) && !listed.includes(order.id), listed)

      const read = (await runClientsReadTool(context, { conversationId: visit.conversationId })).outputPreview
      const token = /^replyToken: (\S+)$/m.exec(read)?.[1]
      assert.ok(token, read)
      assert.equal(await refusal(runClientsServiceRequestTool(context, { replyToken: token, serviceId: order.id,
        input: { Titul: 'Babička' } })), CLIENTS_SERVICE_UNKNOWN)
      const result = JSON.parse((await runClientsServiceRequestTool(context, { replyToken: token,
        serviceId: stock.id, input: { Titul: 'Babička od Němcové' } })).outputPreview) as { state: string }
      assert.equal(result.state, 'proposed')
    } finally {
      const requests = await prisma.commsServiceRequest.findMany({ where: { endpointId: fixture.endpointId },
        select: { id: true } })
      for (const { id } of requests) {
        await prisma.queueJob.deleteMany({ where: { idempotencyKey: `clients-service-start:${id}` } })
      }
      await prisma.commsEndpointService.deleteMany({ where: { endpointId: fixture.endpointId } })
    }
  })
})
