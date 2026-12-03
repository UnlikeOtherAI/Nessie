import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  assertExecutorMcpCallPayload, closeTicketWorkSessionsInTransaction, createExecutorCommand,
  localTicketCodingBindingAvailable, pollExecutorCommand, recordExecutorCommandReceipt,
  ticketWorkSessionOriginsOf, ticketWorkStartReceiptsOf,
} from '@nessie/executor-manage'
import { canonicalExecutorJson, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assignProjectTask } from '@nessie/team-admin'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { prepareRunExecutorToolset } from '../../src/run/execute/run-setup-executor.js'
import { prepareTicketWorkRun } from '../../src/run/execute/ticket-work-standing-gate.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { localTicketSessions } from '../../src/run/local-ticket-coding-sessions.js'
import { ticketWorkCodingObserver } from '../../src/run/ticket-work-coding-sessions.js'
import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { deleteLocalAppsLane, LANE_SECRET, localAppsToolPolicy, seedLocalAppsExecutor } from './executor-lane-fixture.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { runDatabaseTest } from './support.js'

type LocalStart = {
  acknowledge: () => Promise<void>
  assign: () => Promise<void>
  body: { sessionId: string; status: string; totalCostUsd: number }
  closes: (id: string) => Promise<{ ownerKey: string; reason: string }[]>
  editorId: string
  executorId: string
  expectAccessRefused: () => Promise<void>
  expectUnconfirmedStart: () => Promise<void>
  observe: ReturnType<typeof ticketWorkCodingObserver>
  prisma: PrismaClient
  scope: Parameters<typeof ticketWorkCodingObserver>[1]
}

const withDispatchedStart = async (check: (start: LocalStart) => Promise<void>) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const executorId = randomUUID()
  const runIds: string[] = []
  try {
    const toolPolicy = await localAppsToolPolicy(prisma, s.organizationId)
    await prisma.agent.update({ where: { id: s.agentId }, data: { toolPolicy } })
    await seedLocalAppsExecutor(prisma, s.actorContext, { executorId, agentId: s.agentId,
      organizationId: s.organizationId, userId: s.editorId, mcpServers: ['coding-sessions'],
      codingSessions: { ...CODING_FACTS, existingSessions: true, ticketQuestions: true } })
    const task = await newTask(prisma, s)
    await move(prisma, s, task.id, s.columns.inProgress)
    await drainTicketJobs(prisma, s, new Set())
    const run = await prisma.run.findFirstOrThrow({ where: { agentId: s.agentId, ticketWork: { taskId: task.id } } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: run.id } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    runIds.push(run.id)
    const context = await loadRunContext(prisma, payload)
    assert.ok(context)
    const ticketWork = await prepareTicketWorkRun(prisma, { context, payload })
    assert.ok(ticketWork)
    const deps = { prisma, humanAuthorityAdmission: localFixtureAdmission(prisma),
      executorCommandEncryptionSecret: LANE_SECRET } as ExecutionDependencies
    await prepareRunExecutorToolset(deps, { context, hostOutput: null, payload, ticketWork, toolPolicy })
    const [scope] = context.ticketWorkMachine!.coding
    assert.ok(scope)
    const observe = ticketWorkCodingObserver(prisma, scope)
    const binding = await prisma.executorBinding.findFirstOrThrow({
      where: { runId: run.id, executorId, operationKey: 'mcp.call' },
    })
    const commandId = randomUUID(), sessionId = randomUUID()
    const owner = { agentId: s.agentId, actorUserId: s.editorId, contextId: scope.contextId }
    const request = { runId: run.id, owner, args: { server: 'coding-sessions', tool: 'session_start',
      arguments: { agent: 'claude', root: 'nessie', prompt: 'Review the change', title: 'Review: Fix login redirect' } } }
    await prisma.$transaction(async tx => {
      const queue = await tx.queueJob.create({ data: { topic: 'executor.command', payload: { commandId }, status: 'processing' } })
      const call = await tx.toolCall.create({ data: { runId: run.id, agentId: s.agentId, executorBindingId: binding.id,
        toolName: 'coding_session_start', inputSummary: 'Start review', startedAt: new Date() } })
      await createExecutorCommand(tx, { bindingId: binding.id, commandId, toolCallId: call.id, queueJobId: queue.id,
        actorContext: payload.actorContext, encryptionSecret: LANE_SECRET, expiresAt: new Date(Date.now() + 60_000), payload: request })
    })
    assert.deepEqual((await pollExecutorCommand(prisma, LANE_SECRET, executorId, new Date(),
      { humanAuthority: deps.humanAuthorityAdmission }))?.payload, request)
    const receipt = (state: 'accepted' | 'started') => recordExecutorCommandReceipt(prisma, LANE_SECRET, executorId,
      { commandId, occurredAt: new Date().toISOString(), state }, undefined)
    await receipt('accepted')
    await receipt('started')

    const closes = (id: string) => prisma.executorCodingSessionCloseRequest.findMany({
      where: { executorId, sessionId: id }, select: { ownerKey: true, reason: true },
    })
    const assign = async () => {
      const assigned = await assignProjectTask(prisma, { taskId: task.id, organizationId: s.organizationId,
        assigneeUserId: s.editorId, actorContext: s.actorContext })
      assert.ok(assigned && !('error' in assigned))
    }
    const body = { sessionId, status: 'working', totalCostUsd: 0.25 }
    const result = { success: true, content: [{ type: 'text', text: JSON.stringify(body) }] }
    const digest = createHash('sha256').update(canonicalExecutorJson(result)).digest('hex')
    const ack = { commandId, occurredAt: new Date().toISOString(), resultDigest: `sha256:${digest}`,
      state: 'result_acknowledged' }
    const acknowledge = () => recordExecutorCommandReceipt(prisma, LANE_SECRET, executorId, ack, result)
    const expectAccessRefused = () => assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, {
      ...request, args: { server: 'coding-sessions', tool: 'session_status', arguments: { sessionId } },
    }, payload.actorContext))
    const expectUnconfirmedStart = async () => {
      const target = { bindingId: binding.id, executorId, runId: run.id }
      const sessions = await localTicketSessions(prisma, scope, tx =>
        localTicketCodingBindingAvailable(tx, payload.actorContext, target))
      assert.deepEqual(sessions?.live, [])
      assert.deepEqual(sessions?.uncertain, new Set(['implementer', 'reviewer']))
    }
    await check({ acknowledge, assign, body, closes, editorId: s.editorId, executorId, expectUnconfirmedStart,
      expectAccessRefused, observe, prisma, scope })
  } finally {
    try {
      await deleteLocalAppsLane(prisma, { executorId, organizationId: s.organizationId, runIds })
      await s.cleanup()
    } finally { await prisma.$disconnect() }
  }
}

runDatabaseTest('a local Computer completes a dispatched ticket start after reassignment', () =>
  withDispatchedStart(async ({ acknowledge, assign, body, closes, editorId, executorId, observe, prisma, scope }) => {
    const { sessionId } = body
    // The other ordering: a start lands after the teardown caller read an empty list, before it takes the work lock.
    const earlier = randomUUID()
    const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    await prisma.$transaction(async tx => {
      const snapshot = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      assert.deepEqual(snapshot.sessionIds, [])
      await observe('coding_session_start', {}, { sessionId: earlier })
      await closeTicketWorkSessionsInTransaction(tx, [snapshot], 'ticket_left_flow', editorId)
    })
    const expectedClose = [{ ownerKey: scope.ownerKey, reason: 'ticket_left_flow' }]
    assert.deepEqual(await closes(earlier), expectedClose)
    await assign()
    assert.equal((await work()).status, 'cancelled')
    await acknowledge()
    // The receipt alone must close the session, even if nobody is still waiting on this command.
    assert.deepEqual(await closes(sessionId), expectedClose)
    await Promise.all([acknowledge(), observe('coding_session_start', { role: 'reviewer' }, body)])
    assert.equal((await observe('coding_session_start', { role: 'reviewer' }, { ...body, replayed: true }))?.success, false)
    const ended = await work()
    assert.equal(ended.sessionIds.includes(sessionId), false)
    assert.equal(ended.status, 'cancelled')
    assert.equal(Number(ended.costUsd), 0.25)
    const origin = ticketWorkSessionOriginsOf(ended.sessionOrigins)[sessionId]
    assert.deepEqual([origin?.executorId, origin?.actorUserId, origin?.contextId, origin?.role],
      [executorId, editorId, scope.contextId, 'reviewer'])
    assert.deepEqual(await closes(sessionId), expectedClose)
    assert.equal(await prisma.executorCodingSessionCloseRequest.count({ where: { executorId, sessionId: null } }), 0)
  }))

runDatabaseTest('a local start receipt survives worker loss before ticket reassignment', () =>
  withDispatchedStart(async ({
    acknowledge, assign, body, closes, editorId, executorId, expectAccessRefused, expectUnconfirmedStart, prisma, scope,
  }) => {
    const { sessionId } = body
    const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    await acknowledge()
    await acknowledge()
    const active = await work()
    assert.equal(active.status, 'active')
    assert.deepEqual(active.sessionIds, [])
    assert.equal(ticketWorkSessionOriginsOf(active.sessionOrigins)[sessionId], undefined)
    const receipt = ticketWorkStartReceiptsOf(active.sessionOrigins)[sessionId]
    assert.ok(receipt && !receipt.released)
    assert.deepEqual([receipt.origin.executorId, receipt.origin.actorUserId, receipt.origin.contextId],
      [executorId, editorId, scope.contextId])
    await expectAccessRefused()
    await expectUnconfirmedStart()
    assert.deepEqual(await closes(sessionId), [])

    await assign()
    const expectedClose = [{ ownerKey: scope.ownerKey, reason: 'ticket_left_flow' }]
    assert.deepEqual(await closes(sessionId), expectedClose)
    await acknowledge()
    const ended = await work()
    assert.equal(ended.status, 'cancelled')
    assert.deepEqual(ended.sessionIds, [])
    assert.equal(ticketWorkSessionOriginsOf(ended.sessionOrigins)[sessionId], undefined)
    assert.deepEqual(ticketWorkStartReceiptsOf(ended.sessionOrigins)[sessionId], { ...receipt, released: true })
    assert.deepEqual(await closes(sessionId), expectedClose)
    assert.equal(Number(ended.costUsd), body.totalCostUsd)
  }))

runDatabaseTest('the original worker observes a pending start with its reviewer role exactly once', () =>
  withDispatchedStart(async ({ acknowledge, body, observe, prisma, scope }) => {
    await acknowledge()
    await observe('coding_session_start', { role: 'reviewer' }, body)
    await Promise.all([acknowledge(), observe('coding_session_start', { role: 'reviewer' }, { ...body, replayed: true })])
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    assert.deepEqual(work.sessionIds, [body.sessionId])
    assert.equal(ticketWorkStartReceiptsOf(work.sessionOrigins)[body.sessionId], undefined)
    assert.equal(ticketWorkSessionOriginsOf(work.sessionOrigins)[body.sessionId]?.role, 'reviewer')
    assert.equal(Number(work.costUsd), body.totalCostUsd)
  }))
