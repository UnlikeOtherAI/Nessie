import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { CLIENTS_READ_CONFINED_REFUSAL } from '../../src/run/execute/clients-agent-access.js'
import { runClientsBatchProposeTool } from '../../src/run/pa-tools/clients-batch-tool.js'
import { CLIENTS_NOT_FOUND, CLIENTS_READ_ONLY } from '../../src/run/pa-tools/clients-conversations.js'
import { runClientsOutboxReadTool, runClientsMessagePrepareTool,
  runClientsMessageReviseTool } from '../../src/run/pa-tools/clients-outbox-tool.js'
import { runClientsOutreachReadTool } from '../../src/run/pa-tools/clients-outreach-read.js'
import { runClientsAskTool } from '../../src/run/pa-tools/clients-question.js'
import { runClientsServiceRequestTool } from '../../src/run/pa-tools/clients-service-request.js'
import { runClientsTextTool } from '../../src/run/pa-tools/clients-text-tool.js'
import {
  runClientsHandoverTool, runClientsListTool, runClientsReadTool, runClientsReplyTool,
} from '../../src/run/pa-tools/clients-tools.js'
import { enableClientsWriters } from '../clients-writers.js'
import { CUSTOMER_TEXT, withClients } from './clients-fixture.js'

/*
 * A `read` role (docs/standards/clients-meta-channels.md → "Reading and
 * writing"): the agent reads the channel in a scheduled run as in a person's,
 * and every write refuses it in the shared authority function, before
 * anything is sent, prepared or proposed. A stranger's wake reads nothing.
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

const tokenOf = (output: string): string => /^replyToken: (\S+)$/m.exec(output)?.[1] ?? ''

databaseTest('a read role reads the channel in a scheduled run and every write refuses it', async (t) => {
  // The Reads only role is a writer the readers release holds back.
  enableClientsWriters(t)
  await withClients(async (fixture) => {
    await fixture.grant('read')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.misspelled)
    await fixture.prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 0,
      'a read role is never woken by a customer')

    // A scheduled run: no customer's wake, nobody live.
    const scheduled = fixture.toolContext({ conversationId, wake: false })
    const listed = (await runClientsListTool(scheduled, { onlyUnreplied: true, limit: 100 })).outputPreview
    assert.match(listed, new RegExp(`^${conversationId} · `, 'm'))
    const read = (await runClientsReadTool(scheduled, { conversationId })).outputPreview
    assert.match(read, new RegExp(`^Conversation ${conversationId}`))
    assert.match((await runClientsOutboxReadTool(scheduled, { view: 'sent' })).outputPreview, /No Outbox messages/u)
    assert.match((await runClientsOutreachReadTool(scheduled, { action: 'batch_list' })).outputPreview, /"rows":\[\]/u)
    const token = tokenOf(read)
    assert.ok(token)

    // One at a time, each started only when its turn comes.
    const writes: Array<[string, () => Promise<unknown>]> = [
      ['clients_reply', () => runClientsReplyTool(scheduled, { replyToken: token, text: 'Ships tomorrow.' })],
      ['clients_handover', () => runClientsHandoverTool(scheduled, { conversationId, reason: 'Needs a person' })],
      ['clients_text', () => runClientsTextTool(scheduled, { to: '+447700900123', text: 'Hello' })],
      ['clients_message_prepare', () => runClientsMessagePrepareTool(scheduled, { request: 'Follow-ups', messages: [{
        to: { address: 'jana@example.cz', name: 'Jana' }, subject: 'Your order', body: 'Hi Jana',
        reason: 'She asked where her order is.' }] })],
      ['clients_message_revise', () => runClientsMessageReviseTool(scheduled, { messages: [
        { itemId: randomUUID(), body: 'Hi again' }] })],
      ['clients_batch_propose', () => runClientsBatchProposeTool(scheduled, { purpose: 'service', name: 'Opening times',
        body: 'We open at 9.', audience: { recipients: [{ to: 'jana@example.cz' }] } })],
    ]
    // The two customer-wake writes, reached the only way they can be: on this conversation's wake.
    const wake = fixture.toolContext({ conversationId })
    writes.push(
      ['clients_ask', () => runClientsAskTool(wake, { replyToken: token, question: 'Where is order 1042?' })],
      ['clients_service_request', () => runClientsServiceRequestTool(wake, { replyToken: token, serviceId: randomUUID(),
        input: { order: '1042' } })],
    )
    for (const [tool, work] of writes) assert.equal(await refusal(work()), CLIENTS_READ_ONLY, tool)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { conversationId, kind: { not: 'inbound' } } }), 0,
      'nothing was sent or noted')
    assert.equal(await fixture.prisma.outboxItem.count({ where: { organizationId: fixture.organizationId } }), 0)
    assert.equal(await fixture.prisma.outreachBatch.count({ where: { organizationId: fixture.organizationId } }), 0)

    // Another role on another channel writes there, and the read role still refuses on its own channel.
    await fixture.grant('on_request', fixture.instagramEndpointId)
    assert.equal(await refusal(runClientsReplyTool(scheduled, { replyToken: token, text: 'Shipping tomorrow.' })),
      CLIENTS_NOT_FOUND,
      'a conversation on a channel the agent only reads is not one it can answer')
  })
})

databaseTest('a customer\'s wake reads only its own conversation and none of the other reads', async () => {
  await withClients(async (fixture) => {
    await fixture.grant('auto')
    const own = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const other = await fixture.customerWrites(CUSTOMER_TEXT.slang)
    await fixture.prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
    const wake = fixture.toolContext({ conversationId: own.conversationId })
    assert.match((await runClientsReadTool(wake, {})).outputPreview, new RegExp(`^Conversation ${own.conversationId}`))
    assert.notEqual(await refusal(runClientsReadTool(wake, { conversationId: other.conversationId })), '')
    for (const work of [() => runClientsListTool(wake, {}), () => runClientsOutboxReadTool(wake, {}),
      () => runClientsOutreachReadTool(wake, { action: 'batch_list' })]) {
      assert.equal(await refusal(work()), CLIENTS_READ_CONFINED_REFUSAL)
    }
  })
})
