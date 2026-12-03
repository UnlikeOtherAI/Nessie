import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { bridgeReport, enableTicketQuestionWakeGrant } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { runDatabaseTest } from './support.js'
import { drainSessionJobs, reportFrom, withMachinesWorld, workingTicket } from './ticket-work-machines-fixture.js'

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'mock-token'
process.env['OPENAI_API_KEY'] ??= 'mock-token'

runDatabaseTest('a claimed question that expired before run.execute is refunded once without a model call', async () => {
  await withMachinesWorld(['Minis'], async (world, prisma) => {
    const { startMockPipeline } = await import('../../test-harness/pipeline.js')
    const { executeRunJob } = await import('../../src/run/execute.js')
    const pipeline = await startMockPipeline({ workers: 0 })
    try {
      const ticket = await workingTicket(prisma, world)
      await enableTicketQuestionWakeGrant(prisma, ticket.machine)
      const where = { threadId: ticket.threadId }
      const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
      const initial = (await work()).wakeCount
      const questionId = `req-${randomUUID()}`
      const report = (ticketQuestionId?: string) => reportFrom(prisma, ticket.machine, bridgeReport([{
        sessionId: ticket.sessionId, ownerKey: ticket.ownerKey, status: 'working', turn: 3, ticketQuestionId,
      }]))
      await report(questionId)
      await drainSessionJobs(prisma, ticket.workId, new Set())
      const run = await prisma.run.findFirstOrThrow({ where: { ...where, status: 'pending', ticketWorkId: ticket.workId } })
      assert.ok(run.triggerDeliveryId)
      assert.equal((await work()).wakeCount, initial + 1)
      await report()
      const job = await prisma.queueJob.findFirstOrThrow({ where: {
        topic: 'run.execute', payload: { path: ['runId'], equals: run.id },
      } })
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      const messageCount = await prisma.message.count({ where: { ...where, role: 'assistant' } })
      const modelCalls: PropertyKey[] = []
      const deps = { ...pipeline.deps, modelClient: new Proxy(pipeline.deps.modelClient, {
        get(_client, key) { modelCalls.push(key); throw new Error('A withdrawn kickoff reached inference') },
      }) }
      for (const attempt of [1, 2]) {
        await executeRunJob(deps, payload, { attempt, maxAttempts: 3 })
        assert.equal((await work()).wakeCount, initial)
      }
      assert.deepEqual(modelCalls, [])
      const after = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
      assert.deepEqual([after.status, after.startedAt, after.triggerDeliveryId], ['cancelled', null, null])
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: payload.taskId } })).status, 'cancelled')
      assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId } })).status, 'skipped')
      assert.equal(await prisma.message.count({ where: { ...where, role: 'assistant' } }), messageCount)
    } finally {
      await pipeline.stop()
    }
  })
})
