import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { ModelClient, ModelMessage } from '@nessie/runtime'
import { prepareCommsEmailDraft } from '../src/services/comms/email-draft.js'
import { CommsReplyFailure } from '../src/services/comms/reply.js'
import { actor, enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const withDraft = async (run: (input: {
  generate: (callback?: (messages: ModelMessage[]) => Promise<unknown>) => ReturnType<typeof prepareCommsEmailDraft>
  fixture: Parameters<Parameters<typeof withFixture>[0]>[0]
}) => Promise<void>) => withFixture(async (fixture) => {
  const { prisma, endpointId, conversationId, streamId, memberId, organizationId } = fixture
  await enableCommsMonitor(fixture)
  await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
  await prisma.commsConversation.update({ where: { id: conversationId },
    data: { assignedUserId: memberId, state: 'needs_reply' } })
  const inbound = await prisma.commsMessage.create({ data: {
    conversationId, streamId, kind: 'inbound', body: 'Můžete mi poslat čas schůzky?',
    providerMessageId: 'draft-inbound', rfcMessageId: '<draft-inbound@example.test>',
    occurredAt: new Date('2026-10-13T10:00:00Z'),
  } })
  const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
  const generate = (callback: (messages: ModelMessage[]) => Promise<unknown>
    = async () => ({ body: 'Dobrý den, schůzka je v 15:00.' })) => prepareCommsEmailDraft({
    prisma, modelClient: { chatJson: callback } as unknown as ModelClient,
  }, actor(organizationId, memberId), conversationId, {
    streamId, inReplyToMessageId: inbound.id, expectedRevision: conversation.revision,
    expectedSendFenceRevision: conversation.sendFenceRevision, body: 'napiš že v 15 pls',
  })
  await run({ generate, fixture })
})

databaseTest('AI Email uses only its stream and the human brief, and never sends', async () => {
  await withDraft(async ({ generate, fixture: { prisma, conversationId, streamId } }) => {
    const prepared = await generate(async (messages) => {
      const context = JSON.parse(messages[1]!.content) as { brief: string; messages: Array<{ body: string }> }
      assert.equal(context.brief, 'napiš že v 15 pls')
      assert.deepEqual(context.messages.map((message) => message.body), ['Můžete mi poslat čas schůzky?'])
      return { body: 'Dobrý den, schůzka je v 15:00.' }
    })
    assert.equal(prepared.body, 'Dobrý den, schůzka je v 15:00.')
    assert.deepEqual(prepared.to, ['customer@example.test'])
    assert.equal(prepared.streamId, streamId)
    assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'outbound' } }), 0)
  })
})

databaseTest('AI Email refuses stale context before inference', async () => {
  await withDraft(async ({ generate, fixture: { prisma, conversationId } }) => {
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { revision: { increment: 1 } } })
    let called = false
    await assert.rejects(generate(async () => { called = true; return { body: 'No' } }),
      (error) => error instanceof CommsReplyFailure && error.code === 'REPLY_CONTEXT_CHANGED')
    assert.equal(called, false)
  })
})

databaseTest('AI Email hides a result when reply authority is revoked during inference', async () => {
  await withDraft(async ({ generate, fixture: { prisma, endpointId, memberId } }) => {
    await assert.rejects(generate(async () => {
      await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: { endpointId, userId: memberId } } })
      return { body: 'This must not be disclosed.' }
    }), (error) => error instanceof CommsReplyFailure && error.status === 404)
  })
})

databaseTest('AI Email discards a draft if another customer message arrives during inference', async () => {
  await withDraft(async ({ generate, fixture: { prisma, conversationId, streamId } }) => {
    await assert.rejects(generate(async () => {
      await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound', body: 'New question',
        providerMessageId: 'new-draft-inbound', rfcMessageId: '<new@example.test>', occurredAt: new Date('2026-10-13T11:00:00Z') } })
      return { body: 'Old answer' }
    }), (error) => error instanceof CommsReplyFailure && error.code === 'REPLY_CONTEXT_CHANGED')
  })
})

databaseTest('AI Email rejects invalid model output without sending', async () => {
  await withDraft(async ({ generate }) => {
    await assert.rejects(generate(async () => ({ body: '   ' })),
      (error) => error instanceof CommsReplyFailure && error.code === 'DRAFT_UNAVAILABLE')
  })
})

databaseTest('AI Email refuses a sibling selected team before inference', async () => {
  await withDraft(async ({ fixture: { prisma, organizationId, memberId, conversationId, streamId } }) => {
    let called = false
    const latest = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'inbound' } })
    const context = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    await assert.rejects(prepareCommsEmailDraft({ prisma,
      modelClient: { chatJson: async () => { called = true; return { body: 'Forbidden' } } } as unknown as ModelClient,
    }, actor(organizationId, memberId, randomUUID()), conversationId, {
      streamId, inReplyToMessageId: latest.id, expectedRevision: context.revision,
      expectedSendFenceRevision: context.sendFenceRevision, body: '',
    }), (error) => error instanceof CommsReplyFailure && error.status === 404)
    assert.equal(called, false)
  })
})

databaseTest('AI Email requires the current assignee before inference', async () => {
  await withDraft(async ({ generate, fixture: { prisma, conversationId, outsiderId } }) => {
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: outsiderId } })
    let called = false
    await assert.rejects(generate(async () => { called = true; return { body: 'Forbidden' } }),
      (error) => error instanceof CommsReplyFailure && error.status === 404)
    assert.equal(called, false)
  })
})
