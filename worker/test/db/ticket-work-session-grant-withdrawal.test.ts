import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { executorCodingSessionOwnerKey } from '@nessie/db'
import {
  bindTicketExecutors, confirmExecutorAccessChange, prepareExecutorAccessChange, transitionExecutorLifecycle,
} from '@nessie/executor-manage'
import { RunExecuteJobPayloadSchema, ticketWorkCodingSessionContext } from '@nessie/schemas'
import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { deleteLocalAppsLane, localAppsToolPolicy, seedLocalAppsExecutor } from './executor-lane-fixture.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('revoking local ticket access closes unreported and retained sessions for that agent', async () => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const executorId = randomUUID()
  const runIds: string[] = []
  try {
    const toolPolicy = await localAppsToolPolicy(prisma, s.organizationId)
    await prisma.agent.update({ where: { id: s.agentId }, data: { toolPolicy } })
    await seedLocalAppsExecutor(prisma, s.actorContext, { executorId, agentId: s.agentId,
      organizationId: s.organizationId, userId: s.editorId, mcpServers: ['coding-sessions'],
      codingSessions: CODING_FACTS })
    const startTicket = async () => {
      const task = await newTask(prisma, s)
      await move(prisma, s, task.id, s.columns.inProgress)
      await drainTicketJobs(prisma, s, new Set())
      const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { agentId: s.agentId, taskId: task.id } })
      const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
      runIds.push(run.id)
      const queued = await prisma.queueJob.findFirstOrThrow({ where: { runId: run.id, topic: 'run.execute' } })
      await bindTicketExecutors(prisma, { job: RunExecuteJobPayloadSchema.parse(queued.payload),
        workId: work.id, runId: run.id })
      const binding = await prisma.executorBinding.findFirstOrThrow({
        where: { executorId, runId: run.id, operationKey: 'mcp.call' },
      })
      const contextId = ticketWorkCodingSessionContext(work.id, work.taskId)
      const ownerKey = executorCodingSessionOwnerKey(executorId, {
        actorUserId: s.editorId, agentId: s.agentId, contextId,
      })
      assert.equal(binding.codingSessionOwnerKey, ownerKey)
      return { workId: work.id, runId: run.id, contextId, ownerKey }
    }
    const unreported = await startTicket()
    const retained = await startTicket()
    const receiptOnly = await startTicket()
    const sessionId = randomUUID()
    const startedAt = new Date().toISOString()
    const origin = { executorId, actorUserId: s.editorId, contextId: retained.contextId, startedAt }
    await prisma.agentTicketWork.update({ where: { id: retained.workId },
      data: { sessionIds: [sessionId], sessionOrigins: { [sessionId]: origin } } })
    await prisma.run.delete({ where: { id: retained.runId } })
    // The Computer acknowledged the start before the worker recorded a role or the first heartbeat arrived.
    const receiptOrigin = { ...origin, contextId: receiptOnly.contextId }
    await prisma.agentTicketWork.update({ where: { id: receiptOnly.workId }, data: { sessionOrigins: {
      [randomUUID()]: { startReceipt: receiptOrigin, released: false },
      [randomUUID()]: { startReceipt: { ...receiptOrigin, contextId: randomUUID() }, released: true },
    } } })
    await prisma.run.delete({ where: { id: receiptOnly.runId } })
    const unrelatedKey = executorCodingSessionOwnerKey(executorId, { actorUserId: s.editorId, agentId: randomUUID() })
    const report = (keys: string[]) => prisma.executor.update({ where: { id: executorId }, data: { localMcp: [{
      server: 'coding-sessions', available: true, observedAt: startedAt, codingSessions: keys.map(ownerKey => ({
        sessionId: ownerKey === retained.ownerKey ? sessionId : randomUUID(), ownerKey, root: 'repo',
        title: 'Fixture session', agent: 'codex', status: 'working', updatedAt: startedAt,
      })),
    }] } })
    await report([retained.ownerKey, unrelatedKey])
    await transitionExecutorLifecycle(prisma, s.actorContext, { executorId, action: 'pause' })
    const pause = await prisma.executorCodingSessionCloseRequest.findFirstOrThrow({
      where: { executorId, ownerKey: retained.ownerKey, reason: 'executor_paused', resolvedAt: null },
    })
    await transitionExecutorLifecycle(prisma, s.actorContext, { executorId, action: 'resume' })
    // Run retention and an incomplete current view leave the original session record as evidence.
    await report([unrelatedKey])

    const change = async (state: 'allowed' | 'denied') => {
      const prepared = await prepareExecutorAccessChange(prisma, s.actorContext, {
        executorId, change: { kind: 'agent_executor_access', agentId: s.agentId, state },
      })
      await confirmExecutorAccessChange(prisma, s.actorContext, { accessChangeId: prepared.accessChangeId,
        confirmationToken: prepared.confirmationToken, freshVerificationSatisfied: true })
    }
    const pending = () => prisma.executorCodingSessionCloseRequest.findMany({
      where: { executorId, reason: 'access_revoked', resolvedAt: null }, select: { ownerKey: true, sessionId: true },
    })
    await change('denied')
    const priorPause = await prisma.executorCodingSessionCloseRequest.findUniqueOrThrow({ where: { id: pause.id } })
    assert.ok(priorPause.resolvedAt)
    const expected = new Set([unreported.ownerKey, retained.ownerKey, receiptOnly.ownerKey,
      executorCodingSessionOwnerKey(executorId, { actorUserId: s.editorId, agentId: s.agentId })])
    const checkPending = async () => {
      const requests = await pending()
      assert.deepEqual(new Set(requests.map(row => row.ownerKey)), expected)
      assert.ok(requests.every(row => row.sessionId === null))
    }
    await checkPending()
    await change('allowed')
    await checkPending()
    assert.ok(await prisma.executorCodingSessionCloseRequest.findFirst({
      where: { executorId, ownerKey: unrelatedKey, reason: 'executor_paused', resolvedAt: null },
    }), 'withdrawing the agent never upgrades another agent’s pause')
  } finally {
    try {
      await deleteLocalAppsLane(prisma, { executorId, organizationId: s.organizationId, runIds })
      await s.cleanup()
    } finally { await prisma.$disconnect() }
  }
})
