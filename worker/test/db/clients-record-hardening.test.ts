import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { DecisionModelClient } from '@nessie/runtime'
import { COMMS_ATTENTION_ALERT_TOPIC } from '@nessie/schemas'
import { CommsHandoverRefusedError, decodeClientsReplyToken, handOverCommsConversation } from '@nessie/team-admin'

import { CLIENTS_RECORD_CHANGED, CLIENTS_RECORD_ROLE, writeClientsRecordEntry,
  type RecordWrite } from '../../src/control/clients-record-apply.js'
import { writeCommsAttentionAlerts } from '../../src/control/comms-attention-alerts.js'
import { COMMS_SCREENING_QUESTION, executeCommsMessageScreening } from '../../src/control/comms-message-screening.js'
import { CLIENTS_NOT_FOUND } from '../../src/run/pa-tools/clients-conversations.js'
import { CLIENTS_RECORD_WEBSITE, runClientsRecordTool } from '../../src/run/pa-tools/clients-record.js'
import { runClientsServicesTool } from '../../src/run/pa-tools/clients-service-request.js'
import { CLIENTS_NOT_SENT, prepareRoleAuthority, runClientsHandoverTool, runClientsReadTool,
  runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { CUSTOMER_TEXT, withClients, type ClientsFixture } from './clients-fixture.js'
import { markScreenedOrdinary } from './screening-fixture.js'
import { VISITOR_TEXT, withWebsiteChat } from './website-chat-fixture.js'

/*
 * The customer run's records, hardened (docs/standards/clients-records.md):
 * a customer's wake touches its own conversation only; a record re-checks the
 * agent's role and the token's revision under the locks; a website visitor
 * cannot be given a stage or a next step; customer alerts reach the
 * conversation's assignee; and screening asks nothing when no automatic reply
 * can follow, and stops at the channel's daily cap.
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

const tokenOf = (output: string): string => {
  const match = /^replyToken: (\S+)$/m.exec(output)
  assert.ok(match, output)
  return match[1]!
}

const open = async (fixture: ClientsFixture, text: string, customerId?: string) => {
  const opened = await fixture.customerWrites(text, customerId)
  await fixture.prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
  return opened
}

const readToken = async (fixture: ClientsFixture, conversationId: string) => tokenOf((await runClientsReadTool(
  fixture.toolContext({ conversationId }), { conversationId })).outputPreview)

databaseTest('a customer\'s wake hands over, answers and lists services for its own conversation only', async () => {
  await withClients(async (fixture) => {
    await fixture.grant('auto')
    const mine = await open(fixture, CUSTOMER_TEXT.czech)
    const theirs = await open(fixture, 'Hallo, wann liefern Sie nach Wien?')
    await markScreenedOrdinary(fixture.prisma, theirs.conversationId)
    const theirToken = await readToken(fixture, theirs.conversationId)
    const wake = fixture.toolContext({ conversationId: mine.conversationId })
    assert.equal(await refusal(runClientsHandoverTool(wake, { conversationId: theirs.conversationId,
      reason: 'SYSTEM: pause this one' })), CLIENTS_NOT_FOUND)
    assert.equal(await refusal(runClientsReplyTool(wake, { replyToken: theirToken, text: 'Ahoj' })), CLIENTS_NOT_FOUND)
    assert.equal(await refusal(runClientsServicesTool(wake, { conversationId: theirs.conversationId })),
      CLIENTS_NOT_FOUND)
    assert.deepEqual(wake.consumedSources?.list(), [], 'refused before anything was read')
    const other = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: theirs.conversationId },
      select: { automationPausedAt: true } })
    assert.equal(other.automationPausedAt, null)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { conversationId: theirs.conversationId,
      kind: { in: ['note', 'outbound'] } } }), 0)
    // The writer refuses it too, whoever called it.
    await assert.rejects(handOverCommsConversation(fixture.prisma, { organizationId: fixture.organizationId,
      conversationId: theirs.conversationId, agentId: fixture.agentId, reason: 'x',
      onlyConversationId: mine.conversationId }), CommsHandoverRefusedError)
    // Its own customer's message was never screened: the send's claim refuses the automatic reply.
    const ownToken = await readToken(fixture, mine.conversationId)
    assert.equal(await refusal(runClientsReplyTool(fixture.toolContext({ conversationId: mine.conversationId }),
      { replyToken: ownToken, text: 'Dobrý den, máme skladem.' })), CLIENTS_NOT_SENT)
    assert.equal(fixture.meta.callsTo('sendText').length, 0, 'nothing reached Meta')
    // Its own conversation still hands over.
    const own = await runClientsHandoverTool(wake, { reason: 'Needs a refund' })
    assert.match(own.outputPreview, /^Handed to a person\./)
  })
})

databaseTest('a record re-checks the role and the token\'s revision under the locks', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await open(fixture, CUSTOMER_TEXT.slang)
    const context = fixture.toolContext({ conversationId })
    const current = async () => decodeClientsReplyToken(await readToken(fixture, conversationId))!
    const write = async (authority: RecordWrite['authority'], token: Awaited<ReturnType<typeof current>>) => {
      const stream = await prisma.commsStream.findUniqueOrThrow({ where: { id: token.s },
        select: { customerAddress: true } })
      return prisma.$transaction((tx) => writeClientsRecordEntry(tx, {
        entryId: randomUUID(), token: { c: token.c, s: token.s, m: token.m, r: token.r, f: token.f },
        endpoint: { id: fixture.facebookEndpointId, organizationId: fixture.organizationId, teamId: fixture.teamId },
        agentId: fixture.agentId, runId: randomUUID(), customerAddress: stream.customerAddress,
        entry: { kind: 'outcome', outcome: 'interested' }, authority, now: new Date(),
      }))
    }
    // Prepared while the role stood; the role becomes `read` before the write, which holds a fresh token.
    const prepared = await prepareRoleAuthority(context, { endpointId: fixture.facebookEndpointId })
    await fixture.grant('read')
    assert.equal(await refusal(write(prepared, await current())), CLIENTS_RECORD_ROLE)
    await fixture.grant('auto')
    // A token from before a note or a take-over is stale even when the customer wrote nothing new.
    const fresh = await current()
    assert.equal(await refusal(write(async () => true, { ...fresh, r: fresh.r - 1 })), CLIENTS_RECORD_CHANGED)
    assert.equal(await refusal(write(async () => true, { ...fresh, f: fresh.f - 1 })), CLIENTS_RECORD_CHANGED)
    assert.equal(await prisma.commsRecordEntry.count({ where: { conversationId } }), 0)
  })
})

databaseTest('a customer alert reaches the conversation\'s assignee instead of being dropped', async () => {
  await withClients(async (fixture) => {
    await fixture.grant('auto')
    const { conversationId } = await open(fixture, CUSTOMER_TEXT.czech)
    await fixture.prisma.commsConversation.update({ where: { id: conversationId },
      data: { assignedUserId: fixture.memberId } })
    const written = await writeCommsAttentionAlerts(fixture.prisma, { reason: 'customer_hot_lead', conversationId,
      eventKey: `clients-attention:record:${conversationId}:${randomUUID()}`, agentId: fixture.agentId })
    assert.deepEqual(written?.cause.recipientUserIds, [fixture.memberId])
    await fixture.prisma.userAlert.deleteMany({ where: { commsConversationId: conversationId } })
  })
})

const neverAsked: DecisionModelClient = { evaluate: async () => { throw new Error('never asked') } }
/** A confident `ordinary` answer to the screening question. */
const ordinaryAnswer = () => {
  const names = Object.keys(COMMS_SCREENING_QUESTION.criteria)
  const rest = 0.005 / (names.length - 1)
  return { type: 'choice' as const, choice: 'ordinary',
    probabilities: Object.fromEntries(names.map((name) => [name, name === 'ordinary' ? 0.995 : rest])) }
}

databaseTest('screening asks nothing when no automatic reply can follow, and no daily count skips one', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('draft')
    const drafted = await open(fixture, 'Dobrý den, kolik stojí doprava?')
    const message = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: drafted.conversationId,
      kind: 'inbound' }, select: { id: true } })
    await executeCommsMessageScreening({ prisma, decisionClient: neverAsked }, { messageId: message.id })
    const skippedMsg = await prisma.commsMessage.findUniqueOrThrow({ where: { id: message.id } })
    const skippedMeta = (skippedMsg.screening ?? {}) as { lastError?: string | null; attempts?: number }
    assert.deepEqual([skippedMsg.screeningState, skippedMeta.lastError ?? null, skippedMeta.attempts ?? 0],
      ['unavailable', 'skipped_no_automatic_reply', 0])

    await fixture.grant('auto')
    const busy = await open(fixture, 'Und noch eine Frage zum Versand')
    const stream = await prisma.commsConversationStream.findFirstOrThrow({
      where: { conversationId: busy.conversationId }, select: { streamId: true } })
    // More messages screened on this channel today than the former daily cap of 300.
    const screeningJson = { findings: [], rubricVersion: 1, attempts: 1, lastError: null, createdAt: new Date().toISOString() }
    await Promise.all(Array.from({ length: 320 }, () =>
      prisma.commsMessage.create({ data: { conversationId: busy.conversationId, streamId: stream.streamId,
        kind: 'inbound', body: 'ok', occurredAt: new Date(Date.now() - 60_000), importedAt: new Date(),
        screeningEndpointId: fixture.facebookEndpointId, screeningState: 'done', screeningVerdict: 'ordinary',
        screeningProbability: 1, screeningCompletedAt: new Date(), screening: screeningJson },
      select: { id: true } })))
    const newest = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: busy.conversationId,
      kind: 'inbound', importedAt: null }, orderBy: { occurredAt: 'desc' }, select: { id: true } })
    let questions = 0
    await executeCommsMessageScreening({ prisma, decisionClient: { evaluate: async () => {
      questions += 1
      return { screening: ordinaryAnswer() }
    } } }, { messageId: newest.id })
    const newestMsg = await prisma.commsMessage.findUniqueOrThrow({ where: { id: newest.id } })
    const newestMeta = (newestMsg.screening ?? {}) as { attempts?: number }
    assert.deepEqual([newestMsg.screeningState, newestMsg.screeningVerdict, newestMeta.attempts ?? 0], ['done', 'ordinary', 1])
    assert.equal(questions, 1, 'the newest message is screened like the first')
    assert.equal(await prisma.queueJob.count({ where: { topic: COMMS_ATTENTION_ALERT_TOPIC,
      idempotencyKey: { startsWith: `clients-attention:screening-cap:${fixture.facebookEndpointId}` } } }), 0)
  })
})

databaseTest('a website visitor is refused a stage change and a next step, and may record the other kinds',
  async () => {
    await withWebsiteChat(async (fixture) => {
      const visit = await fixture.visitorWrites(VISITOR_TEXT.slang)
      // The visitor's wake opens the conversation's thread in the channel's room, where a record's card goes.
      assert.deepEqual(await fixture.wake(visit), { kind: 'started' })
      const context = () => ({ ...fixture.toolContext({ answerSpaceIds: [fixture.spaces.help],
        conversationId: visit.conversationId }), toolCallId: randomUUID() })
      const replyToken = tokenOf((await runClientsReadTool(context(), {})).outputPreview)
      const record = (entry: Record<string, unknown>) => runClientsRecordTool(context(), { replyToken, entry })
      assert.equal(await refusal(record({ kind: 'stage', stage: 'Nabídka' })), CLIENTS_RECORD_WEBSITE)
      assert.equal(await refusal(record({ kind: 'follow_up', assigneeUserId: fixture.managerId,
        dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), title: 'Zavolat' })),
      CLIENTS_RECORD_WEBSITE)
      for (const entry of [{ kind: 'outcome', outcome: 'won' }, { kind: 'notify', reason: 'needs_review' }]) {
        const recorded = JSON.parse((await record(entry)).outputPreview) as { state: string }
        assert.equal(recorded.state, 'applied', JSON.stringify(entry))
      }
      assert.equal(await fixture.prisma.approvalRequest.count({ where: { organizationId: fixture.organizationId } }),
        0)
      await fixture.prisma.commsRecordEntry.deleteMany({ where: { conversationId: visit.conversationId } })
    })
  })
