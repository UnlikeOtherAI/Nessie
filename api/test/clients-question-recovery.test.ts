import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { setCommsEndpointAgentAccess } from '@nessie/team-admin'
import { recoverClientsQuestionAnswer, recoverClientsQuestionAnswers } from '../../worker/src/control/clients-question-recovery.js'
import { wakeClientsConversation } from '../../worker/src/control/clients-reply-run.js'
import { rerenderClientsReplyKickoff } from '../../worker/src/control/clients-reply-kickoff.js'
import { evaluateClientsSendGate } from '../../worker/src/run/execute/clients-send-gate.js'
import { runClientsReplyTool } from '../../worker/src/run/pa-tools/clients-tools.js'
import { withSmtp } from '../../worker/test/db/clients-email-smtp-fixture.js'
import { clientsQuestionDelivery } from '../src/services/clients-question-delivery.js'
import { receipt, withQuestion } from './clients-question-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

for (const refusal of ['none', 'manager_revoked', 'target_revoked', 'new_customer', 'checkpoint', 'provider_failure'] as const) {
  databaseTest('released answer recovers only its exact pre-inference issuer failure: ' + refusal, async () => {
    await withQuestion(async f => {
      const { cardId } = await f.ask()
      assert.equal((await f.share(cardId, 'Jo, PK0426 je správně, np 🙂')).statusCode, 200)
      await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
      const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
      assert.deepEqual(await wakeClientsConversation(f.prisma, { conversationId: f.conversation.id,
        questionAnswerId: question.id }), { kind: 'started' })
      const failed = await f.prisma.run.findFirstOrThrow({ where: { triggerMessageId: {
        not: f.initialRun.triggerMessageId }, agentId: f.agentId }, orderBy: { createdAt: 'desc' } })
      const task = await f.prisma.task.findFirstOrThrow({ where: { runId: failed.id } })
      await f.prisma.run.update({ where: { id: failed.id }, data: { status: 'failed', finishedAt: new Date() } })
      await f.prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'run.failed', payload: {
        message: refusal === 'provider_failure' ? 'SMTP dispatch failed' : 'UOA_AUTHORIZATION_DENIED' } } })
      assert.equal(await clientsQuestionDelivery(f.prisma, cardId), refusal === 'provider_failure' ? 'stopped' : 'access_required')
      const retained = await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: question.answerNoteId! } })
      if (refusal === 'manager_revoked') await f.prisma.organizationMember.update({ where: {
        organizationId_userId: { organizationId: f.organizationId, userId: f.memberId } }, data: { role: 'member' } })
      if (refusal === 'target_revoked') await setCommsEndpointAgentAccess(f.prisma, { organizationId: f.organizationId,
        endpointId: f.endpointId, agentId: f.agentId, actorUserId: f.memberId, mode: 'draft', questionChannelId: null })
      if (refusal === 'new_customer') {
        const original = await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: question.inboundMessageId } })
        const newer = await f.prisma.commsMessage.create({ data: { conversationId: f.conversation.id,
          streamId: question.streamId, kind: 'inbound', body: 'A different request now',
          occurredAt: new Date(original.occurredAt.getTime() + 1_000) } })
        const latest = await f.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: f.conversation.id,
          kind: 'inbound', importedAt: null, noReplyNeededAt: null },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] })
        assert.equal(latest.id, newer.id, 'the distinct customer request is newer than the original receipt')
      }
      if (refusal === 'checkpoint') await f.prisma.runCheckpoint.create({ data: { organizationId: f.organizationId,
        runId: failed.id, agentId: f.agentId, threadId: failed.threadId!, reason: 'crash', note: 'Existing context' } })
      if (refusal !== 'none') {
        await recoverClientsQuestionAnswer(f.prisma, question.id).catch(error => {
          assert.match(error.message, /question|account|authority/i)
          return null
        })
        const current = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { id: question.id } })
        assert.equal(current.answerRecoveryRunId, null)
        assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id, kind: 'outbound' } }), 0)
        return
      }
      const candidates = await Promise.all([recoverClientsQuestionAnswer(f.prisma, question.id),
        recoverClientsQuestionAnswer(f.prisma, question.id)])
      const recoveredId = candidates.find(id => id !== null)
      assert.ok(recoveredId)
      assert.equal(candidates.filter(Boolean).length, 1, 'concurrent workers claim exactly one fresh recovery')
      assert.equal(await recoverClientsQuestionAnswer(f.prisma, question.id), null)
      await recoverClientsQuestionAnswers(f.prisma)
      const recovered = await f.prisma.run.findUniqueOrThrow({ where: { id: recoveredId } })
      assert.equal(recovered.restartOfRunId, failed.id)
      assert.equal(recovered.continuationOfRunId, null)
      assert.equal(recovered.triggerMessageId, failed.triggerMessageId)
      assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: failed.id } })).status, 'failed')
      assert.deepEqual(await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: retained.id } }), retained)
      const kickoff = await f.prisma.message.findUniqueOrThrow({ where: { id: recovered.triggerMessageId! } })
      assert.match((await rerenderClientsReplyKickoff(f.prisma, { messageId: kickoff.id, metadata: kickoff.metadata,
        agentId: f.agentId, threadId: recovered.threadId! }))!, /without another Send/)
      const answering = f.contextFor(recoveredId)
      const token = await receipt(answering)
      assert.equal((await evaluateClientsSendGate(f.prisma, answering.runContext!, {
        purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: token } })).required, false)
      const copied = await f.prisma.run.create({ data: { id: randomUUID(), agentId: f.agentId,
        threadId: recovered.threadId, triggerMessageId: kickoff.id, restartOfRunId: failed.id, status: 'pending' } })
      const impostor = f.contextFor(copied.id)
      assert.equal((await evaluateClientsSendGate(f.prisma, impostor.runContext!, {
        purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: await receipt(impostor) } })).required, true,
      'a generic copied-kickoff restart never borrows the server-owned recovery binding')
      await f.prisma.run.update({ where: { id: copied.id }, data: { status: 'completed' } })
      assert.equal(await clientsQuestionDelivery(f.prisma, cardId), 'resuming')
      await withSmtp(async (send, received) => {
        answering.commsMailboxSend = send
        const args = { replyToken: token, text: 'Ano, kód PK0426 platí pro váš požadavek.' }
        assert.equal((await runClientsReplyTool(answering, args)).outputPreview, 'Sent to the customer.')
        await runClientsReplyTool(answering, args)
        assert.equal(received.length, 1)
        assert.ok(received[0]!.includes('book-customer@example.test'))
        assert.ok(received[0]!.includes('In-Reply-To: <' + f.incoming.messageId + '>'))
      })
      assert.equal(await clientsQuestionDelivery(f.prisma, cardId), 'sent', 'only actual SMTP settlement claims delivery')
      const readback = await f.app.inject({ method: 'GET', url: '/api/agent-cards/' + cardId })
      assert.equal(JSON.parse(readback.body).data.clientsQuestionDelivery, 'sent')
      assert.equal(await recoverClientsQuestionAnswer(f.prisma, question.id), null)
    })
  })
}
