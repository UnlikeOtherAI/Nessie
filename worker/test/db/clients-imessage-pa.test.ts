import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { encodeClientsReplyToken } from '@nessie/team-admin'

import { CLIENTS_NOT_FOUND } from '../../src/run/pa-tools/clients-conversations.js'
import { runClientsListTool, runClientsReadTool, runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { withClients, type ClientsFixture } from './clients-fixture.js'

/*
 * The owner's own iMessage channel (docs/standards/imessage.md), read by their
 * Personal Assistant: every read is disclosed to the owner alone, not the
 * team, and no Clients action tool reaches the channel at all.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

/** The owner's Mac's channel, with one chat in it. */
const ownChannel = async (fixture: ClientsFixture) => {
  const { prisma } = fixture
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'imessage', label: '+447700900500',
    status: 'active', externalAccountId: `executor:${randomUUID()}`, address: '+447700900500',
    ownerUserId: fixture.memberId,
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId: endpoint.id, externalStreamId: '+447700900123', customerAddress: '+447700900123',
    conversations: { create: { conversation: { create: {
      organizationId: fixture.organizationId, topic: '+447700900123', state: 'needs_reply',
      assignedUserId: fixture.memberId, latestMessageAt: new Date(),
    } } } },
  }, include: { conversations: true } })
  const conversationId = stream.conversations[0]!.conversationId
  const message = await prisma.commsMessage.create({ data: {
    streamId: stream.id, conversationId, kind: 'inbound', body: 'Ahoj, dneska to nestihnu 🙈',
    occurredAt: new Date(), providerMessageId: randomUUID(),
  } })
  return { endpoint, streamId: stream.id, conversationId, messageId: message.id }
}

/** The owner's Personal Assistant, acting for them in their own conversation. */
const assistantFor = (fixture: ClientsFixture): BuiltinToolRuntimeContext => {
  const base = fixture.toolContext({ wake: false })
  return {
    ...base,
    agentKind: 'personal_assistant',
    actorContext: { ...base.actorContext,
      actionContext: { ...base.actorContext.actionContext, effectiveUserId: fixture.memberId } },
    consumedSources: createConsumedSourceSink(),
  } as BuiltinToolRuntimeContext
}

databaseTest('the PA\'s read of its owner\'s iMessage channel is the owner\'s alone, and no action tool reaches it',
  async () => {
    await withClients(async (fixture) => {
      // The agent has a team channel of its own, so "not found" means not one of its channels.
      await fixture.grant('auto')
      const own = await ownChannel(fixture)
      try {
        const reading = assistantFor(fixture)
        const output = (await runClientsReadTool(reading, { conversationId: own.conversationId })).outputPreview
        assert.deepEqual(reading.consumedSources?.list(), [{ scopeType: 'user', scopeId: fixture.memberId }],
          'disclosed to the owner, not to the team')
        assert.match(output, /replyToken: none — answer on iMessage with executor_imessage_send/u)
        const listing = assistantFor(fixture)
        await runClientsListTool(listing, { endpointId: own.endpoint.id })
        assert.deepEqual(listing.consumedSources?.list(), [{ scopeType: 'user', scopeId: fixture.memberId }])

        // A Clients reply is an action tool: the owner's channel is not one of its channels.
        const conversation = await fixture.prisma.commsConversation.findUniqueOrThrow({
          where: { id: own.conversationId } })
        const token = encodeClientsReplyToken({ c: own.conversationId, s: own.streamId, m: own.messageId,
          r: conversation.revision, f: conversation.sendFenceRevision })
        assert.equal(await refusal(runClientsReplyTool(assistantFor(fixture), { replyToken: token, text: 'Jasně' })),
          CLIENTS_NOT_FOUND)
        // A team agent never reads it.
        assert.equal(await refusal(runClientsReadTool(fixture.toolContext({ wake: false }),
          { conversationId: own.conversationId })), CLIENTS_NOT_FOUND)
      } finally {
        await fixture.prisma.commsConversation.deleteMany({ where: { id: own.conversationId } })
        await fixture.prisma.commsEndpoint.delete({ where: { id: own.endpoint.id } })
      }
    })
  })
