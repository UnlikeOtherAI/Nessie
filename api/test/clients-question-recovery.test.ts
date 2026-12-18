import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CLIENTS_REPLY_PURPOSE, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { setCommsEndpointAgentAccess } from '@nessie/team-admin'
import { recoverClientsQuestionAnswer, recoverClientsQuestionAnswers } from '../../worker/src/control/clients-question-recovery.js'
import { wakeClientsConversation } from '../../worker/src/control/clients-reply-run.js'
import { rerenderClientsReplyKickoff } from '../../worker/src/control/clients-reply-kickoff.js'
import { evaluateClientsSendGate } from '../../worker/src/run/execute/clients-send-gate.js'
import { runClientsReadTool, runClientsReplyTool } from '../../worker/src/run/pa-tools/clients-tools.js'
import { withSmtp } from '../../worker/test/db/clients-email-smtp-fixture.js'
import { clientsQuestionDelivery } from '../src/services/clients-question-delivery.js'
import { receipt, replyTokenFrom, withQuestion } from './clients-question-fixture.js'
import { revalidateQueuedRunAdmission } from '../../worker/src/run/execute/queued-run-admission.js'
import { loadRunContext } from '../../worker/src/run/execute/run-context.js'
import { prepareRunExecution } from '../../worker/src/run/execute/run-setup.js'
import { createRunContextController } from '../../worker/src/run/execute/context-controller.js'
import { inheritProtectedRunContext } from '../../worker/src/run/execute/context-assignment.js'
import type { ExecutionDependencies } from '../../worker/src/run/execute/types.js'
import type { DeepWaterHandoffGuard } from '../../worker/src/run/deepwater-handoff-guard.js'
import { QUESTION_RECOVERY_MANIFEST_FAILURE } from '../../worker/src/control/clients-question-recovery-proof.js'
import { claimRunForExecution, withRunExecutorFence } from '../../worker/src/run/execute/lifecycle.js'
import { admitRunSkills } from '../../worker/src/run/execute/run-skill-admission.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
type QuestionFixture = Parameters<Parameters<typeof withQuestion>[0]>[0]

const failBeforeContext = async (f: QuestionFixture, runId: string, failure: string) => {
  await f.prisma.run.update({ where: { id: runId }, data: { status: 'failed', startedAt: new Date(),
    finishedAt: new Date(), goalBudgetRootRunId: runId } })
  const task = await f.prisma.task.findFirstOrThrow({ where: { runId } })
  await f.prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'run.failed', payload: { message: failure } } })
}

const retainedAnswer = async (f: QuestionFixture) => {
  const { cardId } = await f.ask()
  assert.equal((await f.share(cardId, 'Jo, kód PK0426 je správně, np 🙂')).statusCode, 200)
  await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
  let question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
  assert.deepEqual(await wakeClientsConversation(f.prisma, {
    conversationId: f.conversation.id, questionAnswerId: question.id,
  }), { kind: 'started' })
  question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
  const original = await f.prisma.run.findFirstOrThrow({ where: {
    agentId: f.agentId, triggerMessageId: question.answerKickoffMessageId }, orderBy: { createdAt: 'asc' } })
  await failBeforeContext(f, original.id, 'UOA_AUTHORIZATION_DENIED')
  const firstRecovery = await recoverClientsQuestionAnswer(f.prisma, question.id)
  assert.ok(firstRecovery)
  return { question, originalId: original.id, firstRecovery }
}

type PreparedAnswer = { payload: ReturnType<typeof RunExecuteJobPayloadSchema.parse>;
  context: NonNullable<Awaited<ReturnType<typeof loadRunContext>>>; deps: ExecutionDependencies }
const preparedAnswer = (f: QuestionFixture, runId: string,
  use?: (prepared: PreparedAnswer) => Promise<void>) => withRunExecutorFence(runId, async () => {
  const claim = await claimRunForExecution(f.prisma, runId)
  assert.equal(claim.claimed, true)
  const queued = await f.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: runId } } })
  const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
  const context = await loadRunContext(f.prisma, payload)
  assert.ok(context)
  assert.equal(await revalidateQueuedRunAdmission(f.prisma, context, payload), 'admitted')
  await admitRunSkills(f.prisma, context)
  const trigger = await f.prisma.message.findUniqueOrThrow({ where: { id: payload.messageId! } })
  const prompt = await rerenderClientsReplyKickoff(f.prisma, { messageId: trigger.id, metadata: trigger.metadata,
    agentId: f.agentId, threadId: context.run.threadId })
  assert.ok(prompt)
  const forbidden = () => { throw new Error('A customer answer cannot load private memory or external discovery') }
  const deps = { prisma: f.prisma, modelClient: { embed: forbidden }, learnedMemory: { search: forbidden },
    searchConfig: { pool: { query: forbidden } }, queueProvider: {},
    realtimeTransport: {} } as unknown as ExecutionDependencies
  const setup = await prepareRunExecution(deps, payload, context, { isHandoffTurn: false,
    deepWaterHandoffGuard: {} as DeepWaterHandoffGuard, prompt, messageWords: null,
    trigger: { id: trigger.id, rootMessageId: null } })
  const controller = await createRunContextController(deps, payload, context)
  const messages = await controller.prepare(setup.initialMessages)
  assert.ok(JSON.stringify(messages).includes('This fresh question-answer wake'),
    'the actual prepared context admits the canonical released-answer kickoff')
  assert.equal(setup.liveRequester, false)
  assert.equal(setup.checkpoint, null)
  assert.deepEqual(setup.memories, [])
  const prepared = { payload, context, deps }
  await use?.(prepared)
  return prepared
})

const assertFreshRecoveryContext = async (f: QuestionFixture, originalId: string, recoveryId: string) => {
  const job = await f.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: recoveryId } } })
  const unattended = RunExecuteJobPayloadSchema.parse(job.payload)
  const pending = await loadRunContext(f.prisma, unattended)
  assert.ok(pending)
  await assert.rejects(inheritProtectedRunContext({ prisma: f.prisma } as ExecutionDependencies,
    { ...unattended, interactive: true }, pending), /Required parent assignment manifest is unavailable/)
  const { payload, context, deps } = await preparedAnswer(f, recoveryId)
  const copied = await f.prisma.run.create({ data: { agentId: f.agentId, threadId: context.run.threadId,
    triggerMessageId: payload.messageId, restartOfRunId: originalId } })
  const copiedTask = await f.prisma.task.create({ data: { agentId: f.agentId, runId: copied.id,
    organizationId: f.organizationId, purpose: 'An ordinary copied restart' } })
  const copiedPayload = RunExecuteJobPayloadSchema.parse({ ...payload, runId: copied.id, taskId: copiedTask.id,
    actorContext: { ...payload.actorContext,
      actionContext: { ...payload.actorContext.actionContext, taskId: copiedTask.id } } })
  const copiedContext = await loadRunContext(f.prisma, copiedPayload)
  assert.ok(copiedContext)
  await assert.rejects(inheritProtectedRunContext(deps, copiedPayload, copiedContext),
    /Required parent assignment manifest is unavailable/)
  const impostor = f.contextFor(copied.id)
  assert.equal((await evaluateClientsSendGate(f.prisma, impostor.runContext!, {
    purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: await receipt(impostor) } })).required, true,
  'a generic copied-kickoff restart never borrows the server-owned recovery binding')
  await f.prisma.run.update({ where: { id: copied.id }, data: { status: 'completed' } })
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: originalId } })).contextView, null)
}

databaseTest('a failed customer answer is recovered and delivered', async t => {
  await withQuestion(async f => {
    const claimed: string[] = []
    const remember = async (id: string) => { claimed.push(id) }
    await t.test('concurrent maintenance sweeps replace one empty failed recovery and preserve both failures', async () => {
      const { question, originalId, firstRecovery } = await retainedAnswer(f)
      await failBeforeContext(f, firstRecovery, QUESTION_RECOVERY_MANIFEST_FAILURE)
      const retainedRuns = await f.prisma.run.findMany({ where: { id: { in: [originalId, firstRecovery] } },
        orderBy: { id: 'asc' } })
      const note = await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: question.answerNoteId! } })
      await Promise.all([recoverClientsQuestionAnswers(f.prisma, null, remember),
        recoverClientsQuestionAnswers(f.prisma, null, remember)])
      assert.equal(claimed.length, 1, 'the real maintenance sweep claims exactly one replacement under contention')
      const current = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { id: question.id } })
      assert.equal(current.answerRecoveryRunId, claimed[0])
      assert.notEqual(current.answerRecoveryRunId, firstRecovery)
      assert.deepEqual(await f.prisma.run.findMany({ where: { id: { in: [originalId, firstRecovery] } },
        orderBy: { id: 'asc' } }), retainedRuns, 'both failures remain immutable history')
      assert.deepEqual(await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: note.id } }), note)
    })
    const [runId] = claimed
    assert.ok(runId)
    await t.test('the maintenance replacement prepares the shared answer and sends it once over SMTP', async () => {
      await preparedAnswer(f, runId, async prepared => {
        const sending = f.contextFor(runId)
        Object.assign(sending, { actorContext: prepared.payload.actorContext, channel: prepared.context.channel,
          run: prepared.context.run, runContext: prepared.context, consumedSources: prepared.context.consumedSources })
        const read = await runClientsReadTool(sending, {})
        assert.ok(read.outputPreview.includes('PK0426'),
          'the actual prepared run reads the intentionally shared answer through the canonical tool')
        const token = replyTokenFrom(read)
        await withSmtp(async (send, received) => {
          sending.commsMailboxSend = send
          const args = { replyToken: token, text: 'Kód pro váš původní dotaz je PK0426.' }
          assert.equal((await runClientsReplyTool(sending, args)).outputPreview, 'Sent to the customer.')
          await runClientsReplyTool(sending, args)
          assert.equal(received.length, 1)
          assert.ok(received[0]!.includes('In-Reply-To: <' + f.incoming.messageId + '>'))
          assert.ok(received[0]!.includes('book-customer@example.test'))
        })
      })
      await recoverClientsQuestionAnswers(f.prisma, null, remember)
      assert.equal(claimed.length, 1)
      const question = await f.prisma.commsQuestion.findFirstOrThrow({
        where: { agentId: f.agentId, answerRecoveryRunId: runId }, select: { cardId: true },
      })
      assert.equal(await clientsQuestionDelivery(f.prisma, question.cardId), 'sent')
    })
  })
})

for (const refusal of ['context', 'invocation', 'tool_effect', 'checkpoint', 'other_failure',
  'new_customer', 'target_revoked', 'original_context'] as const) {
  databaseTest(`an already-bound answer recovery stays closed for ${refusal}`, async () => {
    await withQuestion(async f => {
      const { question, originalId, firstRecovery } = await retainedAnswer(f)
      await failBeforeContext(f, firstRecovery, refusal === 'other_failure'
        ? 'SMTP dispatch failed' : QUESTION_RECOVERY_MANIFEST_FAILURE)
      if (refusal === 'context' || refusal === 'original_context') await f.prisma.run.update({
        where: { id: refusal === 'context' ? firstRecovery : originalId }, data: { contextViewRevision: 1 } })
      if (refusal === 'invocation') await f.prisma.runInvocation.create({ data: {
        id: `inference:${firstRecovery}:${randomUUID()}`, runId: firstRecovery, rootRunId: firstRecovery, kind: 'inference' } })
      if (refusal === 'tool_effect') await f.prisma.runToolEffect.create({ data: {
        runId: firstRecovery, toolCallId: randomUUID(), toolName: 'clients_reply', state: 'dispatched' } })
      if (refusal === 'checkpoint') await f.prisma.runCheckpoint.create({ data: {
        organizationId: f.organizationId, runId: firstRecovery, agentId: f.agentId,
        threadId: f.initialRun.threadId, reason: 'crash', note: 'Existing work must remain authoritative' } })
      if (refusal === 'new_customer') {
        const original = await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: question.inboundMessageId } })
        await f.prisma.commsMessage.create({ data: { conversationId: f.conversation.id, streamId: question.streamId,
          kind: 'inbound', body: 'pls, a new customer request', occurredAt: new Date(original.occurredAt.getTime() + 1_000) } })
      }
      if (refusal === 'target_revoked') await setCommsEndpointAgentAccess(f.prisma, {
        organizationId: f.organizationId, endpointId: f.endpointId, agentId: f.agentId,
        actorUserId: f.memberId, mode: 'draft', questionChannelId: null })
      await recoverClientsQuestionAnswers(f.prisma)
      assert.equal(await recoverClientsQuestionAnswer(f.prisma, question.id), null)
      assert.equal((await f.prisma.commsQuestion.findUniqueOrThrow({ where: { id: question.id } })).answerRecoveryRunId,
        firstRecovery, 'the existing recovery binding and failed record are preserved')
      assert.equal(await f.prisma.commsMessage.count({ where: {
        conversationId: f.conversation.id, kind: 'outbound' } }), 0)
    })
  })
}

for (const refusal of ['none', 'manager_revoked', 'target_revoked', 'new_customer', 'checkpoint', 'provider_failure'] as const) {
  databaseTest('released answer recovers only its exact pre-inference issuer failure: ' + refusal, async t => {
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
      assert.equal(recovered.triggerDeliveryId, null, 'the retry does not claim a second trigger delivery')
      assert.ok(failed.triggerDeliveryId)
      const [proof] = await f.prisma.$queryRaw<Array<{ verified: boolean; nested_lineage: Record<string, unknown> }>>`
        SELECT verified, nested_lineage FROM independent_run_admission_receipts WHERE run_id = ${recovered.id}::uuid
      `
      assert.equal(proof?.verified, true)
      assert.deepEqual([proof?.nested_lineage.rootDeliveryId, proof?.nested_lineage.parentRunId,
        proof?.nested_lineage.responsibleSubject], [failed.triggerDeliveryId, failed.id, f.memberId])
      assert.equal(recovered.continuationOfRunId, null)
      assert.equal(recovered.triggerMessageId, failed.triggerMessageId)
      assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: failed.id } })).status, 'failed')
      assert.deepEqual(await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: retained.id } }), retained)
      await t.test('the first recovery admits fresh context and a copied restart cannot inherit context or send', () =>
        assertFreshRecoveryContext(f, failed.id, recoveredId))
      await t.test('only the bound recovery can send the answer and mark the customer card delivered', async () => {
        const kickoff = await f.prisma.message.findUniqueOrThrow({ where: { id: recovered.triggerMessageId! } })
        assert.match((await rerenderClientsReplyKickoff(f.prisma, { messageId: kickoff.id, metadata: kickoff.metadata,
          agentId: f.agentId, threadId: recovered.threadId! }))!, /without another Send/)
        const answering = f.contextFor(recoveredId)
        const token = await receipt(answering)
        assert.equal((await evaluateClientsSendGate(f.prisma, answering.runContext!, {
          purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: token } })).required, false)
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
        const readback = await f.app.inject({ method: 'GET', url: '/api/v1/agents/agent-cards/' + cardId })
        assert.equal(readback.statusCode, 200, readback.body)
        assert.equal(JSON.parse(readback.body).data.clientsQuestionDelivery, 'sent')
        assert.equal(await recoverClientsQuestionAnswer(f.prisma, question.id), null)
      })
    })
  })
}
