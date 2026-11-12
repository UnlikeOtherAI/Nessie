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
    const ccIdentity = await prisma.commsContactIdentity.create({ data: { organizationId: org.id,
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
    assert.equal(cc.contactId, null, 'Cc evidence does not establish a contact identity assignment')
    assert.equal(cc.companyName, null)
    assert.equal(cc.businessRecordId, null)
    assert.equal(jessica.displayName, 'Jessica')
    assert.equal(jessica.companyName, null)
    assert.equal((await prisma.commsCrmMessageReview.findUnique({ where: { messageId: message.id } }))?.status, 'done')
    const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: org.id,
      teamId: team.id, provider: 'deepcrm', connectionRef: 'new-current-crm' } })
    await prisma.commsContactIdentityAssignment.create({ data: {
      identityId: ccIdentity.id, authorityId: authority.id, kind: 'person', provider: 'deepcrm',
      objectId: 'person', providerRecordId: 'stale-person-id', requestId: randomUUID(),
      sourceContactId: ccContact.id, resultContactId: ccContact.id, resultRevision: 1,
      actorUserId: randomUUID(),
    } })
    await executeCommsCrmSuggestionReview({ prisma, ledgerSigningConfigured: false,
      decisionClient: {} as never,
      decide: async () => ({ anythingNew: { choice: 'new' } }) as never,
      extract: async () => [{ kind: 'person', displayName: 'Jessica', companyName: null,
        sourceText: 'My colleague Jessica may join.', values: { name: 'Jessica' } }],
    }, { messageId: message.id, force: true })
    const currentCards = await prisma.commsCrmMessageSuggestion.findMany({ where: {
      messageId: message.id, supersededAt: null },
    })
    assert.equal(currentCards.length, 2,
      'a local Cc assignment cannot replace an exact live CRM email check')
    assert.ok(currentCards.every((card) => card.authorityId === authority.id))
    assert.equal((await prisma.commsCrmMessageSuggestion.count({ where: { messageId: message.id,
      supersededAt: { not: null } } })), 2)
    const outbound = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      streamId: stream.id, kind: 'outbound', deliveryState: 'sent', authorUserId: randomUUID(),
      body: 'Our office is at 10 Oak Road.', ccAddresses: ['zoe@example.test'], occurredAt: new Date() } })
    await executeCommsCrmSuggestionReview({ prisma, ledgerSigningConfigured: false,
      decisionClient: {} as never,
      decide: async () => ({ anythingNew: { choice: 'new' } }) as never,
      extract: async () => [{ kind: 'location', displayName: 'Office', companyName: null,
        subject: 'business',
        sourceText: 'Our office is at 10 Oak Road.', values: { address: { line1: '10 Oak Road' } } }],
    }, { messageId: outbound.id, knownBusinessCard: { displayName: 'Office', redactedKeys: [],
      values: { address: { line1: '10 oak road', city: 'London' } } } })
    const outboundCards = await prisma.commsCrmMessageSuggestion.findMany({ where: { messageId: outbound.id } })
    assert.equal(outboundCards.length, 1, 'matching structured address is already known')
    assert.equal(outboundCards[0]?.sourceKind, 'cc')
    assert.equal(outboundCards[0]?.displayName, 'zoe@example.test')
    const fencedMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      streamId: stream.id, kind: 'inbound', body: 'Jessica will join.',
      ccAddresses: ['fenced@example.test'], occurredAt: new Date() } })
    const oldGeneration = randomUUID()
    await prisma.commsCrmMessageReview.create({ data: { messageId: fencedMessage.id,
      status: 'pending', reviewGeneration: oldGeneration } })
    await executeCommsCrmSuggestionReview({ prisma, ledgerSigningConfigured: false,
      decisionClient: {} as never,
      decide: async () => {
        await prisma.commsCrmMessageReview.update({ where: { messageId: fencedMessage.id },
          data: { status: 'unavailable', reviewGeneration: randomUUID(),
            lastError: 'crm_context_unavailable' } })
        return { anythingNew: { choice: 'new' } } as never
      },
      extract: async () => [{ kind: 'person', displayName: 'Jessica', companyName: null,
        sourceText: 'Jessica will join.', values: { name: 'Jessica' } }],
    }, { messageId: fencedMessage.id, contextProvided: true,
      reviewGeneration: oldGeneration })
    assert.equal(await prisma.commsCrmMessageSuggestion.count({ where: {
      messageId: fencedMessage.id } }), 0, 'stale Jev work cannot persist model or CC proposals')
    const fenced = await prisma.commsCrmMessageReview.findUniqueOrThrow({
      where: { messageId: fencedMessage.id } })
    assert.equal(fenced.status, 'unavailable')
    assert.equal(fenced.reviewedAt, null)
    assert.equal(fenced.contextReviewedAt, null)
    const arrivalMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      streamId: stream.id, kind: 'inbound', body: 'Ravi will join.', occurredAt: new Date() } })
    await executeCommsCrmSuggestionReview({ prisma, ledgerSigningConfigured: false,
      decisionClient: {} as never,
      decide: async () => {
        await prisma.commsCrmMessageReview.upsert({ where: { messageId: arrivalMessage.id },
          create: { messageId: arrivalMessage.id, status: 'pending', reviewGeneration: randomUUID() },
          update: { status: 'pending', reviewGeneration: randomUUID() } })
        return { anythingNew: { choice: 'new' } } as never
      },
      extract: async () => [{ kind: 'person', displayName: 'Ravi', companyName: null,
        sourceText: 'Ravi will join.', values: { name: 'Ravi' } }],
    }, { messageId: arrivalMessage.id })
    assert.equal(await prisma.commsCrmMessageSuggestion.count({ where: {
      messageId: arrivalMessage.id } }), 0, 'arrival cannot overwrite a newer viewer review')
    const arrivalReview = await prisma.commsCrmMessageReview.findUniqueOrThrow({
      where: { messageId: arrivalMessage.id } })
    assert.equal(arrivalReview.status, 'pending')
    assert.equal(arrivalReview.reviewedAt, null)
  })

dbTest('an owner-only channel\'s message never reaches a CRM model, and nothing is announced', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { email: `imessage-crm-${suffix}@example.test` } })
  const org = await prisma.organization.create({ data: { name: `iMessage CRM ${suffix}` } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Clients' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: org.id, teamId: team.id,
    provider: 'imessage', label: '+447700900500', externalAccountId: `executor:${suffix}`,
    address: '+447700900500', ownerUserId: owner.id } })
  const conversation = await prisma.commsConversation.create({ data: { organizationId: org.id,
    topic: '+447700900123', state: 'needs_reply' } })
  const stream = await prisma.commsStream.create({ data: { endpointId: endpoint.id,
    externalStreamId: '+447700900123', customerAddress: '+447700900123',
    conversations: { create: { conversationId: conversation.id } } } })
  const message = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
    streamId: stream.id, kind: 'inbound', body: 'Ahoj, tady Jana z firmy Kovo, moje kolegyně Petra se ozve.',
    occurredAt: new Date() } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: owner.id } })
    await prisma.$disconnect()
  })
  const asked: string[] = []
  const announced: unknown[] = []
  await executeCommsCrmSuggestionReview({ prisma, ledgerSigningConfigured: false,
    decisionClient: {} as never,
    decide: async () => { asked.push('decide'); return { anythingNew: { choice: 'new' } } as never },
    extract: async () => {
      asked.push('extract')
      return [{ kind: 'person', displayName: 'Petra', companyName: null, sourceText: 'Petra', values: { name: 'Petra' } }]
    },
    realtime: { publishWs: async (scopes) => { announced.push(scopes) } },
  }, { messageId: message.id })
  assert.deepEqual(asked, [], 'no model is asked about the owner\'s private messages')
  assert.deepEqual(announced, [])
  assert.equal(await prisma.commsCrmMessageSuggestion.count({ where: { messageId: message.id } }), 0)
})
