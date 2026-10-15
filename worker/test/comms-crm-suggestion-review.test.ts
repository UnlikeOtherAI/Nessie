import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { executeCommsCrmSuggestionReview } from '../src/control/comms-crm-suggestion-review.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a known communications-only CC still gets a CRM card and does not inherit the sender company',
  async (t) => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const org = await prisma.organization.create({ data: { name: `Suggestions ${suffix}` } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Clients' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: org.id,
      teamId: team.id, provider: 'email', label: 'Shared', externalAccountId: suffix,
      address: `shared-${suffix}@example.test` } })
    const sender = await prisma.commsContact.create({ data: { organizationId: org.id, teamId: team.id } })
    const ccContact = await prisma.commsContact.create({ data: { organizationId: org.id, teamId: team.id } })
    const senderIdentity = await prisma.commsContactIdentity.create({ data: { organizationId: org.id,
      teamId: team.id, contactId: sender.id, provider: 'email', senderKey: 'casey@example.test',
      firstSeenAt: new Date(), lastSeenAt: new Date() } })
    await prisma.commsContactIdentity.create({ data: { organizationId: org.id,
      teamId: team.id, contactId: ccContact.id, provider: 'email', senderKey: 'maya@example.test',
      firstSeenAt: new Date(), lastSeenAt: new Date() } })
    const conversation = await prisma.commsConversation.create({ data: { organizationId: org.id,
      topic: 'A deal', state: 'needs_reply' } })
    const stream = await prisma.commsStream.create({ data: { endpointId: endpoint.id,
      externalStreamId: suffix, customerAddress: 'casey@example.test', identityId: senderIdentity.id,
      conversations: { create: { conversationId: conversation.id } } } })
    const message = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      streamId: stream.id, kind: 'inbound', body: 'My colleague Jessica may join.',
      ccAddresses: ['maya@example.test'], occurredAt: new Date() } })
    t.after(async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.$disconnect()
    })
    await executeCommsCrmSuggestionReview({ prisma, ledgerSigningConfigured: false,
      decisionClient: {} as never,
      decide: async () => ({ anythingNew: { choice: 'new' } }) as never,
      extract: async () => [{ kind: 'person', displayName: 'Jessica', companyName: null,
        sourceText: 'My colleague Jessica may join.', values: { name: 'Jessica' } }],
    }, { messageId: message.id })
    const cards = await prisma.commsCrmMessageSuggestion.findMany({ where: { messageId: message.id },
      orderBy: { sourceKind: 'asc' } })
    assert.equal(cards.length, 2)
    const cc = cards.find((card) => card.sourceKind === 'cc')!
    const jessica = cards.find((card) => card.sourceKind === 'message')!
    assert.equal(cc.displayName, 'maya@example.test')
    assert.equal(cc.contactId, ccContact.id)
    assert.equal(cc.companyName, null)
    assert.equal(cc.businessRecordId, null)
    assert.equal(jessica.displayName, 'Jessica')
    assert.equal(jessica.companyName, null)
    assert.equal((await prisma.commsCrmMessageReview.findUnique({ where: { messageId: message.id } }))?.status, 'done')
  })
