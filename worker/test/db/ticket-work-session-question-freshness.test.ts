import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { drainPendingThreadMessages, TICKET_QUESTION_AWAITING_REPORT } from '@nessie/db'
import { bridgeReport, enableTicketQuestionWakeGrant } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { revalidateClaimedTicketQuestions } from '../../src/run/execute/ticket-question-kickoff.js'
import { dispatchTicketWorkSession } from '../../src/control/ticket-work-session-wake.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import { drainSessionJobs, finishRuns, reportFrom, sessionJobs, withMachinesWorld, workingTicket } from './ticket-work-machines-fixture.js'

for (const stage of ['dispatch', 'pending', 'claimed', 'pending folded', 'claimed folded', 'cleared', 'exhausted'] as const) {
  runDatabaseTest(`a fresh heartbeat reconciles a silent ticket question at ${stage}`, async () => {
    await withMachinesWorld(['Minis'], async (world, prisma) => {
      const { machine, ownerKey, sessionId, workId, threadId } = await workingTicket(prisma, world)
      await enableTicketQuestionWakeGrant(prisma, machine)
      const scope = { threadId, agentId: world.agentId }
      const questionId = `req-${randomUUID()}`
      const key = `session:${sessionId}:3:${questionId}`
      const delivery = () => prisma.agentTriggerDelivery.findFirstOrThrow({
        where: { triggerId: world.triggerId, dedupeKey: key },
      })
      const wakes = async () => (await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: workId } })).wakeCount
      const report = (current?: string, observedAt = new Date()) => reportFrom(prisma, machine, bridgeReport([{
        sessionId, ownerKey, turn: 3, status: 'working', ticketQuestionId: current,
      }], observedAt))
      const seen = new Set<string>()
      const dispatch = () => drainSessionJobs(prisma, workId, seen)
      const folded = stage.endsWith('folded')
      const initial = await wakes()
      if (folded || stage === 'pending') await prisma.run.create({ data: { ...scope, status: 'running' } })
      if (folded) {
        await reportFrom(prisma, machine, bridgeReport([{ sessionId, ownerKey, turn: 2, status: 'waiting_for_input' }]))
        await dispatch()
      }
      await report(questionId)
      const original = (await sessionJobs(prisma, workId)).find(job => job.idempotencyKey === key)!
      if (stage === 'exhausted') {
        seen.add(original.id)
        await prisma.queueJob.update({ where: { id: original.id }, data: { status: 'dead', attempt: 3 } })
      } else {
        if (stage !== 'dispatch' && stage !== 'cleared') await dispatch()
        if (stage === 'claimed folded') {
          await finishRuns(prisma, threadId)
          assert.ok(await drainPendingThreadMessages(prisma, scope))
        }
        await prisma.executor.update({ where: { id: machine }, data: { lastSeenAt: new Date(Date.now() - 120_000) } })
        if (stage.startsWith('pending')) {
          await finishRuns(prisma, threadId)
          assert.equal(Boolean(await drainPendingThreadMessages(prisma, scope)), folded)
        } else if (stage.startsWith('claimed')) {
          const run = await prisma.run.findFirstOrThrow({ where: { ...scope, ticketWorkId: workId, status: 'pending' } })
          const result = await prisma.$transaction(tx => revalidateClaimedTicketQuestions(tx, {
            ...scope, workId, messageId: run.triggerMessageId!, runId: run.id,
          }))
          assert.equal(result, folded ? 'updated' : 'cancelled')
        } else {
          await dispatch()
        }
        assert.equal((await delivery()).errorMessage, TICKET_QUESTION_AWAITING_REPORT)
        assert.equal(await wakes(), initial + Number(folded))
        assert.equal(await prisma.runThreadPendingMessage.count({ where: scope }), 0)
        await prisma.queueJob.update({ where: { id: original.id }, data: { status: 'done' } })
      }
      const previousDelivery = stage === 'exhausted' ? null : (await delivery()).id
      await report(stage === 'cleared' ? undefined : questionId, new Date(Date.now() - 115_000))
      await dispatch()
      await report(stage === 'cleared' ? undefined : questionId)
      await dispatch()
      const after = await delivery()
      if (previousDelivery) assert.equal(after.id, previousDelivery)
      if (stage !== 'cleared') {
        await dispatchTicketWorkSession(prisma, {
          workId, sessionId, organizationId: world.organizationId, questionId, turn: 3, status: 'working',
        }, {
          retry: { reuseDeliveryId: after.id, retryCount: 1 }, humanAuthorityAdmission: localFixtureAdmission(prisma),
        })
      }
      assert.equal(after.status, stage === 'cleared' ? 'skipped' : 'delivered')
      assert.equal(await wakes(), initial + Number(folded) + Number(stage !== 'cleared'))
      assert.equal(await prisma.message.count({ where: { threadId, metadata: {
        path: ['ticketWorkEvent', 'session', 'questionId'], equals: questionId,
      } } }), Number(stage !== 'cleared'))
    })
  })
}
