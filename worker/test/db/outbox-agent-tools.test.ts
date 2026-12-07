import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  CLIENTS_MESSAGE_PREPARE_TOOL_ID,
  CLIENTS_MESSAGE_REVISE_TOOL_ID,
  CLIENTS_OUTBOX_READ_TOOL_ID,
} from '@nessie/schemas'
import { sendBackOutboxItems } from '@nessie/team-admin'

import { clientsReplyRunHolds } from '../../src/run/execute/clients-reply-setup.js'
import {
  runClientsMessagePrepareTool,
  runClientsMessageReviseTool,
  runClientsOutboxReadTool,
} from '../../src/run/pa-tools/clients-outbox-tool.js'
import { withOutreachAgent, type OutreachAgentFixture } from './outreach-agent-fixture.js'
import { authorizeCrmWriteDisclosure } from '../../src/run/execute/crm-write-disclosure.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'

/*
 * `clients_message_prepare`, `clients_outbox_read` and `clients_message_revise`
 * against the database (docs/standards/clients-outbox.md → "Agent tools"):
 * preparing adds one item per person on the agent's own channel and sends
 * nothing; a note a person sent back is read and rewritten by the agent that
 * prepared it, and only that agent; a customer's wake holds none of them.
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

/** What the agent might write: other languages, slang and misspellings are kept exactly as written. */
const MESSAGES = [
  { body: 'Dobrý den, pane Nováku, nechcete ochutnat naše pivo z Mill Lane?', to: '+420777123456', name: 'Jan Novák' },
  { body: 'Hallo Herr Bauer, dürfen wir Ihnen ein Fass zum Probieren bringen?', to: '+491701234567',
    name: 'Lukas Bauer' },
  { body: 'yo sam, wanna try our pale on ur handpull? 🍺', to: '+447700900123', name: 'Sam O’Neil' },
  { body: 'Helo Dave, woud you like a tastng next weak?', to: '+447700900877', name: 'Dave Corbett' },
].map(({ body, name, to }) => ({ body, reason: 'A free house close to the brewery.', to: { address: to, name } }))

/** A run of Scout's with no conversation to post its card into; the card is the run's, not this test's. */
const context = async (fixture: OutreachAgentFixture, input: { userId?: string | null; runId?: string } = {}) =>
  ({ ...(await fixture.toolContext(input)), runContext: undefined })

databaseTest('preparing adds one message per person, sends nothing and keeps every word as written', async () => {
  await withOutreachAgent(async (fixture) => {
    const run = await context(fixture, { userId: fixture.managerId })
    const output = (await runClientsMessagePrepareTool(run, { messages: MESSAGES, request: 'Pubs within ten miles' }))
      .outputPreview
    assert.match(output, /4 messages wait in Clients › Outbox/u)
    assert.match(output, /Nothing was sent/u)
    const items = await fixture.prisma.outboxItem.findMany({ where: { organizationId: fixture.organizationId },
      include: { request: true } })
    assert.equal(items.length, 4)
    assert.deepEqual(items.map((item) => item.body).sort(), MESSAGES.map((message) => message.body).sort())
    assert.ok(items.every((item) => item.status === 'to_review' && item.channel === 'sms'
      && item.endpointId === fixture.smsEndpointId))
    assert.equal(items[0]!.request!.requestedByUserId, fixture.managerId, 'the live person is the requester')
    assert.equal(items[0]!.request!.agentId, fixture.agentId)
    const sent = await fixture.prisma.commsMessage.count({ where: { conversation: {
      organizationId: fixture.organizationId } } })
    assert.equal(sent, 0, 'preparing sends nothing')
    const edited = await runClientsMessageReviseTool(run, { idempotencyKey: 'explicit-edit',
      messages: [{ replacesItemId: items[0]!.id, expectedRevision: 0, body: 'An updated draft.' }] })
    assert.match(edited.outputPreview, /1 rewritten message/)
    const history = await runClientsOutboxReadTool(run, { itemId: items[0]!.id, history: true })
    assert.equal(JSON.parse(history.outputPreview).versions[0].version, 1)
    assert.equal(JSON.parse((await runClientsOutboxReadTool(run, { itemId: items[0]!.id, version: 1 }))
      .outputPreview).body, items[0]!.body)

    const replay = (await runClientsMessagePrepareTool({ ...run, toolCallId: randomUUID() },
      { messages: MESSAGES.slice(0, 2),
      requestId: items[0]!.requestId! })).outputPreview
    assert.match(replay, /Nothing new was added/u, 'the same run adds to its own request, without repeats')
  })
})

databaseTest('a run nobody is live in may prepare; the requester is then nobody in particular', async () => {
  await withOutreachAgent(async (fixture) => {
    await runClientsMessagePrepareTool(await context(fixture, { userId: null }),
      { messages: MESSAGES.slice(0, 1), request: 'Weekly follow-ups' })
    const request = await fixture.prisma.outboxRequest.findFirstOrThrow({ where: {
      organizationId: fixture.organizationId } })
    assert.equal(request.requestedByUserId, null)
  })
})

databaseTest('an agent on no SMS or email channel has nothing to prepare from, and the input must be whole',
  async () => {
    await withOutreachAgent(async (fixture) => {
      await fixture.prisma.commsEndpointAgentAccess.deleteMany({ where: { agentId: fixture.agentId } })
      assert.match(await refusal(runClientsMessagePrepareTool(await context(fixture, { userId: fixture.managerId }),
        { messages: MESSAGES, request: 'Pubs' })), /no account a message could leave from|not been added/u)
    })
    await withOutreachAgent(async (fixture) => {
      const run = await context(fixture, { userId: fixture.managerId })
      assert.match(await refusal(runClientsMessagePrepareTool(run, { messages: MESSAGES })), /requestId/u)
      assert.match(await refusal(runClientsMessagePrepareTool(run, { messages: MESSAGES,
        requestId: randomUUID() })), /No request of yours has that requestId/u)
    })
  })

databaseTest('a note sent back is read and rewritten by the agent that prepared it', async () => {
  await withOutreachAgent(async (fixture) => {
    const run = await context(fixture, { userId: fixture.managerId })
    await runClientsMessagePrepareTool(run, { messages: MESSAGES.slice(0, 2), request: 'Pubs within ten miles' })
    const [first] = await fixture.prisma.outboxItem.findMany({ where: { organizationId: fixture.organizationId },
      orderBy: { createdAt: 'asc' } })
    assert.match((await runClientsOutboxReadTool(run, {})).outputPreview, /No Outbox messages are in with_agent/u)
    await fixture.prisma.$transaction((tx) => sendBackOutboxItems(tx, { organizationId: fixture.organizationId,
      teamId: fixture.teamId, userId: fixture.managerId }, first!.id, { everyWaiting: true, expectedRevision: 0,
      note: 'Neuvádějte cenu, pozvěte je na ochutnávku.' }))
    const read = (await runClientsOutboxReadTool(run, {})).outputPreview
    assert.match(read, /Neuvádějte cenu/u)
    assert.match(read, new RegExp(first!.id, 'u'))
    const card = JSON.parse(read.split('\n')[0]!).items.find((item: { id: string }) => item.id === first!.id)
    assert.equal(card.canChange, true)
    assert.equal(card.canSend, false)
    const revised = (await runClientsMessageReviseTool({ ...run, toolCallId: randomUUID() }, { messages: [
      { body: 'Dobrý den, pane Nováku, přijďte ochutnat naše pivo — bez závazků.', itemId: first!.id },
    ] })).outputPreview
    assert.match(revised, /back in To review/u)
    const back = await fixture.prisma.outboxItem.findUniqueOrThrow({ where: { id: first!.id } })
    assert.equal(back.status, 'to_review')
    assert.ok(back.rewrittenAt)
    assert.match(back.body, /bez závazků/u)
  })
})

test('a customer’s wake holds none of the Outbox tools', () => {
  for (const tool of [CLIENTS_MESSAGE_PREPARE_TOOL_ID, CLIENTS_MESSAGE_REVISE_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID]) {
    assert.equal(clientsReplyRunHolds(tool), false, tool)
  }
})

/**
 * An Outbox item has no disclosure basis, so after the agent read private
 * conversation (docs/standards/clients-outbox.md → "Source admission") it is
 * prepared only with the exact-request permit, which the authorizer mints only
 * for the sole author's own live request.
 */
databaseTest('an Outbox message from private words needs their sole author\'s exact request', async () => {
  await withOutreachAgent(async (fixture) => {
    const base = await context(fixture, { userId: fixture.managerId })
    const request = await fixture.prisma.message.create({ data: { threadId: fixture.threadId, role: 'user',
      userId: fixture.managerId, content: 'Připrav prvnímu z nich SMS přesně tak, jak jsem ji napsala.' } })
    await fixture.prisma.run.update({ where: { id: base.run.id }, data: { triggerMessageId: request.id } })
    const privateRun = (authors: string[]) => {
      const sources = createConsumedSourceSink()
      for (const author of authors) {
        sources.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: fixture.roomId })
      }
      sources.openRequestedReads({ userId: fixture.managerId, messageId: request.id, scopeKeys: new Set() })
      return { ...base, consumedSources: sources, run: { ...base.run, messageId: request.id },
        actorContext: { ...base.actorContext, actionContext: { ...base.actorContext.actionContext,
          agentId: fixture.agentId as never, channelId: fixture.roomId as never,
          toolId: CLIENTS_MESSAGE_PREPARE_TOOL_ID } } }
    }
    const input = { messages: MESSAGES.slice(0, 1), request: 'Mill Lane tasting' }
    const mint = (run: ReturnType<typeof privateRun>) => authorizeCrmWriteDisclosure({
      prisma: fixture.prisma, actorContext: run.actorContext, agentId: fixture.agentId, runId: run.run.id,
      threadId: fixture.threadId, messageId: request.id, channelId: fixture.roomId,
      organizationId: fixture.organizationId, teamId: fixture.teamId, toolCallId: run.toolCallId ?? '',
      toolName: CLIENTS_MESSAGE_PREPARE_TOOL_ID, args: input, sources: run.consumedSources,
      liveRequester: true, parentAgentId: null, assertSourcesCurrent: async () => undefined,
      runUtility: async () => '{"write":true}' })

    const foreign = privateRun([fixture.managerId, fixture.responderId])
    assert.equal((await mint(foreign)).status, 'denied', 'another author\'s words get no permit')
    assert.match(await refusal(runClientsMessagePrepareTool(foreign, input)), /exact request/u)
    const own = privateRun([fixture.managerId])
    assert.match(await refusal(runClientsMessagePrepareTool(own, input)), /exact request/u,
      'without the permit even their own words stay out')
    assert.equal(await fixture.prisma.outboxItem.count({ where: { organizationId: fixture.organizationId } }), 0)

    const admission = await mint(own)
    assert.equal(admission.status, 'authorized')
    if (admission.status !== 'authorized') return
    const output = await runClientsMessagePrepareTool({ ...own, crmWriteDisclosurePermit: admission.permit }, input)
    assert.match(output.outputPreview, /1 message waits in Clients › Outbox/u)
    await assert.rejects(runClientsMessagePrepareTool({ ...own, crmWriteDisclosurePermit: admission.permit }, input),
      /exact request/u, 'the permit is spent')
  })
})
