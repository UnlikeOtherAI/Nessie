import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  assertExecutorMcpCallPayload, closeTicketWorkSessionsInTransaction, confirmExecutorAccessChange,
  createExecutorCommand,
  localTicketCodingBindingAvailable, pollExecutorCommand, prepareExecutorAccessChange, recordExecutorCommandReceipt,
  readExecutorCommandResult, requestExecutorCommandCancellation,
  ticketWorkSessionOriginsOf, ticketWorkStartReceiptsOf,
} from '@nessie/executor-manage'
import { canonicalExecutorJson, ExecutorMcpCallPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assignProjectTask, updateProjectTask } from '@nessie/team-admin'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { prepareRunExecutorToolset } from '../../src/run/execute/run-setup-executor.js'
import { prepareTicketWorkRun } from '../../src/run/execute/ticket-work-standing-gate.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { localTicketSessions } from '../../src/run/local-ticket-coding-sessions.js'
import { deliveryReceipt } from '../../src/run/ticket-work-delivery.js'
import { ticketWorkCodingObserver } from '../../src/run/ticket-work-coding-sessions.js'
import { retryTicketReviewStatus, TICKET_REVIEW_STATUS_RETRY_TOPIC } from '../../src/run/ticket-review-status-retry.js'
import { heartbeat, pairKey } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { deleteLocalAppsLane, LANE_SECRET, localAppsToolPolicy, seedLocalAppsExecutor } from './executor-lane-fixture.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork, SESSION } from './ticket-work-fixture.js'
import { signedTicketComputer } from './ticket-work-start-proof-fixture.js'
import { drainSessionJobs, sessionJobs } from './ticket-work-machines-fixture.js'
import { withLostTicketStartReply } from '../../../executor/test/coding-session-lost-reply-fixture.js'
import { runDatabaseTest } from './support.js'

const pullUrl = 'https://github.com/example/project/pull/19'
const reviewedHead = 'a'.repeat(40)
const reviewer = { provider: 'claude', model: 'sonnet', versionId: 'published-review-policy' } as const
type Role = 'implementer' | 'reviewer'

type LocalStart = {
  failStart: () => Promise<void>
  successorStart: (role: Role) => Promise<{ success: boolean; output: string }>
  waitForReview: (key: string, failure?: { code: string; beforeReceipt: () => Promise<void> }) => Promise<void>
  resumeFromWake: () => Promise<void>
  polledPayload: unknown
  commandId: string
  computer: Awaited<ReturnType<typeof signedTicketComputer>>
  acknowledge: () => Promise<void>
  assign: () => Promise<void>
  body: { sessionId: string; status: string; totalCostUsd: number }
  closes: (id: string) => Promise<{ ownerKey: string; reason: string }[]>
  editorId: string
  executorId: string
  statusAccess: () => Promise<void>
  expectUnconfirmedStart: () => Promise<void>
  observe: ReturnType<typeof ticketWorkCodingObserver>
  prisma: PrismaClient
  seed: Awaited<ReturnType<typeof seedTicketWork>>
  scope: Parameters<typeof ticketWorkCodingObserver>[1]
}

const withDispatchedStart = async (
  check: (start: LocalStart) => Promise<void>, workerRole?: Role,
  scenario?: 'race' | 'review' | 'review-legacy' | 'cancel-offered' | 'lost-offer' | 'bridge-drop',
) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const executorId = randomUUID()
  const runIds: string[] = []
  const root = scenario === 'bridge-drop' ? 'work' : 'nessie'
  try {
    const toolPolicy = { ...await localAppsToolPolicy(prisma, s.organizationId), ticket_move: true }
    await prisma.agent.update({ where: { id: s.agentId }, data: { toolPolicy } })
    await seedLocalAppsExecutor(prisma, s.actorContext, { executorId, agentId: s.agentId,
      organizationId: s.organizationId, userId: s.editorId, mcpServers: ['coding-sessions'],
      codingSessions: { ...CODING_FACTS, rootNames: [root], models: { claude: ['sonnet'] },
        existingSessions: true, ...(scenario === 'review-legacy' ? {} : { ticketQuestions: true }) } })
    const task = await newTask(prisma, s)
    await move(prisma, s, task.id, s.columns.inProgress)
    const seen = new Set<string>()
    await drainTicketJobs(prisma, s, seen)
    const run = await prisma.run.findFirstOrThrow({ where: { agentId: s.agentId, ticketWork: { taskId: task.id } } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: run.id } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    runIds.push(run.id)
    const context = await loadRunContext(prisma, payload)
    assert.ok(context)
    const ticketWork = await prepareTicketWorkRun(prisma, { context, payload })
    assert.ok(ticketWork)
    if (scenario === 'review' || scenario === 'review-legacy') {
      context.coreDocuments = [{ role: 'identity', markdown: 'Delivery reviewer: claude sonnet', versionId: reviewer.versionId }]
      await prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })
      await prisma.agentTicketWork.update({ where: { id: ticketWork.workId }, data: { pullRequestUrl: pullUrl,
        deliveryReceipt: { deliveryPolicy: reviewer, generation: reviewedHead, hold: {
          agentId: s.agentId, runId: run.id, at: new Date().toISOString() } } } })
    }
    // Only the result waiter disappears. The command has committed and its daemon still acknowledges it.
    const stoppedWorker = prisma.$extends({ query: { executorCommand: { async findUnique({ args, query }) {
      if (args.select?.resultCiphertext) throw new Error('fixture worker stopped after dispatch')
      return query(args)
    } } } })
    const deps = { prisma: workerRole ? stoppedWorker : prisma, humanAuthorityAdmission: localFixtureAdmission(prisma),
      atRestEncryptionKeyRing: LANE_SECRET, executorCommandEncryptionSecret: LANE_SECRET } as ExecutionDependencies
    const tools = await prepareRunExecutorToolset(deps, { context, hostOutput: null, payload, ticketWork, toolPolicy })
    const [scope] = context.ticketWorkMachine!.coding
    assert.ok(scope)
    const observe = ticketWorkCodingObserver(prisma, scope)
    const binding = await prisma.executorBinding.findFirstOrThrow({
      where: { runId: run.id, executorId, operationKey: 'mcp.call' },
    })
    let commandId: string = randomUUID()
    const sessionId = randomUUID()
    const owner = { agentId: s.agentId, actorUserId: s.editorId, contextId: scope.contextId }
    const request = { runId: run.id, owner, args: { server: 'coding-sessions', tool: 'session_start',
      arguments: { agent: 'claude', root: 'nessie', prompt: 'Review the change', title: 'Review: Fix login redirect' } } }
    const start = (toolset: typeof tools, role: Role) => toolset.dispatch('coding_session_start', {
      role, agent: 'claude', root, task: 'Review the change',
    }, randomUUID())
    let next = { context, payload, ticketWork }
    const successorStart = async (role: Role) => start(await prepareRunExecutorToolset(deps,
      { ...next, hostOutput: null, toolPolicy }), role)
    if (workerRole) {
      if (scenario === 'race') {
        const competing = await Promise.allSettled([start(tools, workerRole), successorStart(workerRole)])
        assert.equal(competing.filter(row => row.status === 'rejected'
          && /fixture worker stopped after dispatch/u.test(String(row.reason))).length, 1)
        assert.equal(competing.filter(row => row.status === 'fulfilled' && !row.value.success).length, 1)
        assert.equal(await prisma.executorCommand.count({ where: { bindingId: binding.id } }), 1)
      } else await assert.rejects(start(tools, workerRole), /fixture worker stopped after dispatch/u)
      const command = await prisma.executorCommand.findFirstOrThrow({ where: { bindingId: binding.id } })
      assert.equal(command.ticketStartRole, workerRole)
      commandId = command.id
      await prisma.queueJob.update({ where: { id: command.queueJobId }, data: { status: 'processing' } })
    } else {
      await prisma.$transaction(async tx => {
        const queue = await tx.queueJob.create({ data: { topic: 'executor.command', payload: { commandId }, status: 'processing' } })
        const call = await tx.toolCall.create({ data: { runId: run.id, agentId: s.agentId,
          executorBindingId: binding.id,
          toolName: 'coding_session_start', inputSummary: 'Start review', startedAt: new Date() } })
        await createExecutorCommand(tx, { bindingId: binding.id, commandId, toolCallId: call.id, queueJobId: queue.id,
          actorContext: payload.actorContext, encryptionSecret: LANE_SECRET,
          expiresAt: new Date(Date.now() + 60_000), payload: request })
      })
    }
    const computer = await signedTicketComputer(prisma, executorId)
    const polled = await computer.poll()
    assert.equal(polled?.commandId, commandId)
    if (!workerRole) assert.deepEqual(polled?.payload, request)
    if (scenario === 'cancel-offered') {
      await requestExecutorCommandCancellation(prisma, commandId)
      assert.equal(await pollExecutorCommand(prisma, LANE_SECRET, executorId), null)
      assert.equal((await successorStart('reviewer')).success, false)
    }
    if (scenario !== 'lost-offer') {
      await computer.receipt(commandId, 'accepted')
      await computer.receipt(commandId, 'started')
    }
    const prepareSuccessor = async () => {
      const successor = await prisma.run.findFirstOrThrow({ where: { threadId: run.threadId,
        ticketWorkId: scope.workId, id: { not: run.id } } })
      runIds.push(successor.id)
      const queued = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: successor.id } })
      const nextPayload = RunExecuteJobPayloadSchema.parse(queued.payload)
      const nextContext = await loadRunContext(prisma, nextPayload)
      assert.ok(nextContext)
      const nextWork = await prepareTicketWorkRun(prisma, { context: nextContext, payload: nextPayload })
      assert.ok(nextWork)
      next = { context: nextContext, payload: nextPayload, ticketWork: nextWork }
    }
    const resumeFromWake = async () => {
      await finishRuns(prisma, run.threadId)
      await drainSessionJobs(prisma, scope.workId, new Set())
      await prepareSuccessor()
      next.context.coreDocuments = context.coreDocuments
      await prisma.run.update({ where: { id: next.payload.runId }, data: { status: 'running' } })
    }
    if (scenario === 'race') {
      await finishRuns(prisma, run.threadId)
      await updateProjectTask(prisma, { taskId: task.id, organizationId: s.organizationId, actorId: s.editorId,
        fields: { detail: 'Also verify the redirect target.' }, origin: SESSION })
      await drainTicketJobs(prisma, s, seen)
      await prepareSuccessor()
    }

    const closes = (id: string) => prisma.executorCodingSessionCloseRequest.findMany({
      where: { executorId, sessionId: id }, select: { ownerKey: true, reason: true },
    })
    const assign = async () => {
      const assigned = await assignProjectTask(prisma, { taskId: task.id, organizationId: s.organizationId,
        assigneeUserId: s.editorId, actorContext: s.actorContext })
      assert.ok(assigned && !('error' in assigned))
    }
    // A mutable machine title or role hint cannot change the role the server dispatched.
    const body = { sessionId, status: 'working', totalCostUsd: 0.25, title: 'Updated title',
      role: workerRole === 'reviewer' ? 'implementer' : 'reviewer' }
    const result = { success: true, content: [{ type: 'text', text: JSON.stringify(body) }] }
    const digest = createHash('sha256').update(canonicalExecutorJson(result)).digest('hex')
    const ack = { commandId, occurredAt: new Date().toISOString(), resultDigest: `sha256:${digest}`,
      state: 'result_acknowledged' }
    const acknowledge = () => recordExecutorCommandReceipt(prisma, LANE_SECRET, executorId, ack, result)
    const failStart = async () => {
      const failure = { success: false, code: 'coding_session_model_unavailable' }
      const failedDigest = createHash('sha256').update(canonicalExecutorJson(failure)).digest('hex')
      await recordExecutorCommandReceipt(prisma, LANE_SECRET, executorId,
        { ...ack, resultDigest: `sha256:${failedDigest}` }, failure)
    }
    const waitForReview: LocalStart['waitForReview'] = async (key, failure) => {
      // Collect the successor's real wait command precisely when it starts waiting for the Computer.
      const answering = prisma.$extends({ query: { executorCommand: { async findUnique({ args, query }) {
        if (args.select?.resultCiphertext && args.where.id) {
          const cmd = await prisma.executorCommand.findUniqueOrThrow({ where: { id: args.where.id } })
          await prisma.queueJob.update({ where: { id: cmd.queueJobId }, data: { status: 'processing' } })
          const envelope = await pollExecutorCommand(prisma, LANE_SECRET, executorId, new Date(),
            { humanAuthority: deps.humanAuthorityAdmission })
          assert.equal(envelope?.commandId, cmd.id)
          const { args: bridgeCall } = ExecutorMcpCallPayloadSchema.parse(envelope?.payload)
          assert.equal(bridgeCall.tool, scenario === 'review-legacy' ? 'session_status' : 'session_question_status')
          if (scenario !== 'review-legacy') assert.equal(bridgeCall.arguments?.role, 'reviewer')
          assert.equal(bridgeCall.arguments?.sessionId, sessionId)
          if (failure) {
            await computer.receipt(cmd.id, 'accepted')
            await computer.receipt(cmd.id, 'started')
            await failure.beforeReceipt()
            await computer.receipt(cmd.id, 'result_acknowledged', { success: false, code: failure.code })
            return query(args)
          }
          for (const state of ['accepted', 'started'] as const) await recordExecutorCommandReceipt(prisma, LANE_SECRET,
            executorId, { commandId: cmd.id, occurredAt: new Date().toISOString(), state }, undefined)
          const verdict = { sessionId, agent: reviewer.provider, status: 'waiting_for_input', turn: 1, lastResult: {
            text: `APPROVED ${pullUrl} ${reviewedHead} ${key}`, providerModel: reviewer.model,
            subtype: 'success', isError: false, permissionDenials: [] } }
          const result = { success: true, content: [{ type: 'text', text: JSON.stringify(verdict) }] }
          const digest = createHash('sha256').update(canonicalExecutorJson(result)).digest('hex')
          await recordExecutorCommandReceipt(prisma, LANE_SECRET, executorId, { commandId: cmd.id,
            occurredAt: new Date().toISOString(), state: 'result_acknowledged', resultDigest: `sha256:${digest}` }, result)
        }
        return query(args)
      } } } })
      const successor = await prepareRunExecutorToolset({ ...deps, prisma: answering } as ExecutionDependencies,
        { ...next, hostOutput: null, toolPolicy })
      const result = await successor.dispatch('coding_session_wait', { role: 'reviewer' }, randomUUID())
      assert.equal(result.success, !failure, result.output)
    }
    const statusAccess = () => assertExecutorMcpCallPayload(prisma, binding.id, {
      ...request, args: { server: 'coding-sessions', tool: 'session_status', arguments: { sessionId } },
    }, payload.actorContext)
    const expectUnconfirmedStart = async () => {
      const target = { bindingId: binding.id, executorId, runId: run.id }
      const sessions = await localTicketSessions(prisma, scope, tx =>
        localTicketCodingBindingAvailable(tx, payload.actorContext, target))
      assert.deepEqual(sessions?.live, [])
      assert.deepEqual(sessions?.uncertain, new Set(['implementer', 'reviewer']))
    }
    await check({ acknowledge, assign, body, closes, commandId, computer, failStart, successorStart, waitForReview,
      editorId: s.editorId, executorId, statusAccess, expectUnconfirmedStart, observe, prisma, scope, seed: s,
      resumeFromWake, polledPayload: polled?.payload })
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
    acknowledge, assign, body, closes, editorId, executorId, statusAccess, expectUnconfirmedStart, prisma, scope,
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
    await assert.rejects(statusAccess())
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


for (const role of ['implementer', 'reviewer'] as const) {
  runDatabaseTest(`a local receipt recovers the dispatched ${role} on active work after worker loss`, () =>
    withDispatchedStart(async ({ acknowledge, body, closes, executorId, prisma, scope, statusAccess }) => {
      await acknowledge()
      await acknowledge()
      const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      const origin = ticketWorkSessionOriginsOf(work.sessionOrigins)[body.sessionId]
      assert.deepEqual(work.sessionIds, [body.sessionId])
      assert.deepEqual([origin?.role ?? 'implementer', origin?.actorUserId, origin?.contextId, origin?.executorId],
        [role, scope.actorUserId, scope.contextId, executorId])
      assert.equal(Number(work.costUsd), body.totalCostUsd)
      assert.deepEqual(await closes(body.sessionId), [])
      await statusAccess()
    }, role))
}

runDatabaseTest('a stamped local receipt closes under its original binding when its authorization revision changes', () =>
  withDispatchedStart(async ({ acknowledge, body, closes, executorId, prisma, scope, statusAccess }) => {
    await prisma.executor.update({ where: { id: executorId }, data: { authorizationRevision: { increment: 1 } } })
    await acknowledge()
    await acknowledge()
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    assert.equal(work.status, 'active')
    assert.deepEqual(work.sessionIds, [])
    assert.equal(ticketWorkSessionOriginsOf(work.sessionOrigins)[body.sessionId]?.role, 'reviewer')
    assert.deepEqual(await closes(body.sessionId), [{ ownerKey: scope.ownerKey, reason: 'access_revoked' }])
    await assert.rejects(statusAccess())
  }, 'reviewer'))

runDatabaseTest('one pending local start reserves its role through delivery and releases it on failure', () =>
  withDispatchedStart(async ({ failStart, successorStart }) => {
    assert.equal((await successorStart('implementer')).success, false)
    await assert.rejects(successorStart('reviewer'), /fixture worker stopped after dispatch/u)
    await failStart()
    await assert.rejects(successorStart('implementer'), /fixture worker stopped after dispatch/u)
  }, 'implementer', 'race'))

runDatabaseTest('the recovered reviewer records its first verdict for the original held head without resending', () =>
  withDispatchedStart(async ({ acknowledge, body, commandId, prisma, scope, successorStart, waitForReview }) => {
    const command = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
    assert.ok(command.ticketReviewKey)
    assert.equal(command.ticketReviewGeneration, reviewedHead)
    assert.equal((await successorStart('reviewer')).success, false)
    await acknowledge()
    await acknowledge()
    await waitForReview(command.ticketReviewKey)
    const current = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    const receipt = deliveryReceipt.parse(current.deliveryReceipt)
    assert.equal(receipt.reviewSessionId, body.sessionId)
    assert.equal(receipt.reviews?.[body.sessionId]?.head, reviewedHead)
    assert.equal(receipt.reviews?.[body.sessionId]?.key, command.ticketReviewKey)
    assert.ok(receipt.hold)
    assert.equal(receipt.approval, undefined)
  }, 'reviewer', 'review'))

for (const changed of ['generation', 'reviewKey'] as const) {
  runDatabaseTest(`a recovered reviewer cannot claim a changed ${changed}`, () =>
    withDispatchedStart(async ({ acknowledge, prisma, scope }) => {
      const current = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      const receipt = deliveryReceipt.parse(current.deliveryReceipt)
      receipt[changed] = changed === 'generation' ? 'b'.repeat(40) : randomUUID()
      await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: { deliveryReceipt: receipt } })
      await acknowledge()
      const after = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      assert.deepEqual(after.deliveryReceipt, receipt)
    }, 'reviewer', 'review'))
}

runDatabaseTest('a partial scan cannot release a retained session at first delivery of a queued start', () =>
  withDispatchedStart(async ({ failStart, successorStart, prisma, scope, executorId }) => {
    await failStart()
    await assert.rejects(successorStart('reviewer'), /fixture worker stopped after dispatch/u)
    const pending = await prisma.executorCommand.findFirstOrThrow({ where: {
      binding: { ticketWorkId: scope.workId }, state: 'leased', ticketStartRole: 'reviewer' } })
    const retained = randomUUID()
    const work = await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: { sessionIds: [retained] } })
    const now = new Date(Math.max(Date.now(), work.updatedAt.getTime() + 1))
    await heartbeat(prisma, { executorId, key: await pairKey(prisma, executorId), now,
      localMcp: [{ server: 'coding-sessions', available: true, observedAt: now.toISOString(),
        codingSessions: [], codingSessionsVerifiedComplete: false }] })
    await prisma.queueJob.update({ where: { id: pending.queueJobId }, data: { status: 'processing' } })
    assert.equal(await pollExecutorCommand(prisma, LANE_SECRET, executorId, now), null)
    const refused = await prisma.executorCommand.findUniqueOrThrow({ where: { id: pending.id } })
    assert.equal(refused.ticketStartDelivered, false)
    const result = await readExecutorCommandResult(prisma, LANE_SECRET, pending.id)
    assert.match(String(result?.message), /yet to confirm its reviewer session/u)
    assert.deepEqual((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })).sessionIds,
      [retained])
  }, 'reviewer'))

runDatabaseTest('an outstanding review whose head changes before first delivery never reaches the Computer', () =>
  withDispatchedStart(async ({ failStart, successorStart, prisma, scope, executorId }) => {
    await failStart()
    await assert.rejects(successorStart('reviewer'), /fixture worker stopped after dispatch/u)
    const pending = await prisma.executorCommand.findFirstOrThrow({ where: {
      binding: { ticketWorkId: scope.workId }, state: 'leased', ticketStartRole: 'reviewer' } })
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    const receipt = deliveryReceipt.parse(work.deliveryReceipt)
    await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: {
      deliveryReceipt: { ...receipt, generation: 'b'.repeat(40) } } })
    await prisma.queueJob.update({ where: { id: pending.queueJobId }, data: { status: 'processing' } })
    assert.equal(await pollExecutorCommand(prisma, LANE_SECRET, executorId), null)
    const refused = await prisma.executorCommand.findUniqueOrThrow({ where: { id: pending.id } })
    assert.equal(refused.state, 'result_acknowledged')
    assert.equal(refused.ticketStartDelivered, false)
    await assert.rejects(successorStart('reviewer'), /fixture worker stopped after dispatch/u)
  }, 'reviewer', 'review'))

runDatabaseTest('replaying an admitted local start after granting another agent access keeps the session', () =>
  withDispatchedStart(async ({ acknowledge, body, closes, executorId, prisma, scope, seed }) => {
    await acknowledge()
    const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId },
      select: { sessionIds: true, sessionOrigins: true, costUsd: true } })
    const admitted = await work()
    assert.deepEqual(admitted.sessionIds, [body.sessionId])
    const other = await prisma.agent.create({ data: {
      name: 'Second agent', organizationId: seed.organizationId, teamId: seed.teamId,
    } })
    const before = await prisma.executor.findUniqueOrThrow({ where: { id: executorId },
      select: { authorizationRevision: true } })
    const change = await prepareExecutorAccessChange(prisma, seed.actorContext, {
      executorId, change: { kind: 'agent_executor_access', agentId: other.id, state: 'allowed' },
    })
    const confirmed = await confirmExecutorAccessChange(prisma, seed.actorContext, {
      accessChangeId: change.accessChangeId, confirmationToken: change.confirmationToken,
      freshVerificationSatisfied: true,
    })
    assert.ok(confirmed.authorizationRevision > before.authorizationRevision)
    await acknowledge()
    assert.deepEqual(await work(), admitted)
    assert.deepEqual(await closes(body.sessionId), [])
  }, 'reviewer'))

runDatabaseTest('a cancellation after delivery keeps the role reserved until the machine acknowledges the start', () =>
  withDispatchedStart(async ({ acknowledge, body, closes, scope }) => {
    await acknowledge()
    assert.deepEqual(await closes(body.sessionId), [{ ownerKey: scope.ownerKey, reason: 'access_revoked' }])
  }, 'reviewer', 'cancel-offered'))

runDatabaseTest('an expired signed offer lost before journaling is fenced before a replacement can start', () =>
  withDispatchedStart(async ({ commandId, computer, prisma, successorStart }) => {
    await assert.rejects(successorStart('reviewer'), /fixture worker stopped after dispatch/u)
    assert.equal((await successorStart('implementer')).success, false)
    await prisma.executorCommand.update({
      where: { id: commandId }, data: { payloadExpiresAt: new Date(Date.now() - 1_000) },
    })
    await assert.rejects(successorStart('implementer'), /fixture worker stopped after dispatch/u)
    const fenced = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
    assert.equal(fenced.state, 'unknown_outcome')
    assert.equal(fenced.startedAt, null)
    for (const state of ['accepted', 'started'] as const) {
      await assert.rejects(computer.receipt(commandId, state), { code: 'EXECUTOR_COMMAND_REPLAY' })
    }
    await computer.receipt(commandId, 'result_acknowledged', { code: 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME', success: false })
  }, 'implementer', 'lost-offer'))

runDatabaseTest('a dropped bridge reply reserves the role until the signed host claim recovers one session', () =>
  withDispatchedStart(async ({ commandId, computer, polledPayload, prisma, scope, successorStart }) => {
    const { args } = ExecutorMcpCallPayloadSchema.parse(polledPayload)
    assert.equal(args.tool, 'session_start')
    assert.ok(args.arguments)
    await withLostTicketStartReply(commandId, scope.ownerKey, args.arguments, async (result, session) => {
      await computer.receipt(commandId, 'result_acknowledged', result)
      assert.equal((await successorStart('implementer')).success, false)
      await computer.report([{ available: true, observedAt: new Date().toISOString(), server: args.server,
        codingSessions: [session] }])
      const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      assert.deepEqual(work.sessionIds, [session.sessionId])
      const starts = await prisma.executorCommand.findMany({ where: {
        ticketStartRole: 'implementer', binding: { ticketWorkId: scope.workId },
      }, select: { id: true, ticketStartSessionId: true } })
      assert.deepEqual(starts, [{ id: commandId, ticketStartSessionId: session.sessionId }])
    })
  }, 'implementer', 'bridge-drop'))

for (const outcome of ['successful', 'ambiguous'] as const) {
  runDatabaseTest(`a reviewer turn reported before the ${outcome} receipt survives a bridge disconnect`, () =>
    withDispatchedStart(async ({ body, commandId, computer, executorId, prisma, resumeFromWake, scope, statusAccess,
      waitForReview }) => {
      const command = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
      assert.ok(command.ticketReviewKey)
      const reportedAt = new Date()
      const report = (scan = reportedAt) => computer.report([{
        available: true, observedAt: scan.toISOString(), server: 'coding-sessions', codingSessions: [{
          agent: 'claude', localStartCommandId: commandId, ownerKey: scope.ownerKey, root: 'nessie', sessionId: body.sessionId,
          status: 'waiting_for_input', title: 'Review complete', turn: 1, updatedAt: scan.toISOString(),
        }],
      }], scan)
      const result = outcome === 'successful'
        ? { success: true, content: [{ type: 'text', text: JSON.stringify(body) }] }
        : { success: false, code: 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME' }
      const receipt = () => computer.receipt(commandId, 'result_acknowledged', result)
      await report()
      const expected = [`session:${body.sessionId}:1:waiting_for_input`]
      const wakeKeys = async () => (await sessionJobs(prisma, scope.workId)).map(job => job.idempotencyKey)
      const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      assert.deepEqual(await wakeKeys(), [])
      await assert.rejects(statusAccess())
      const disconnectedAt = new Date(+reportedAt + (outcome === 'successful' ? 0 : 1_000))
      await computer.report([], disconnectedAt)
      const machine = await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })
      assert.deepEqual(machine.localMcp, [])
      const partialAt = new Date(+disconnectedAt + 100)
      if (outcome === 'ambiguous') await computer.report([{ available: true, server: 'coding-sessions',
        observedAt: partialAt.toISOString(), codingSessions: [], codingSessionsVerifiedComplete: false }], partialAt)
      assert.equal(await prisma.executorHostSession.count({ where: { executorId, sessionId: body.sessionId } }), 0)
      assert.deepEqual((await work()).sessionIds, [])
      assert.deepEqual(await wakeKeys(), [])
      await assert.rejects(statusAccess())
      await receipt()
      assert.deepEqual(await wakeKeys(), expected)
      assert.equal(Object.hasOwn((await work()).sessionOrigins as object, 'pendingReviewerReport'), false)
      await statusAccess()
      await report()
      await receipt()
      assert.deepEqual(await wakeKeys(), expected)
      const reconnectedAt = new Date(Math.max(Date.now(), +partialAt + 1))
      await report(reconnectedAt)
      assert.deepEqual(await wakeKeys(), expected)
      await resumeFromWake()
      await waitForReview(command.ticketReviewKey)
      const delivery = deliveryReceipt.parse((await work()).deliveryReceipt)
      assert.equal(delivery.reviewSessionId, body.sessionId)
      assert.equal(delivery.reviews?.[body.sessionId]?.head, reviewedHead)
      assert.equal(delivery.reviews?.[body.sessionId]?.key, command.ticketReviewKey)
      assert.ok(delivery.hold)
      assert.equal(delivery.approval, undefined)
      const closedAt = new Date(Math.max(Date.now(), +reconnectedAt + 1))
      const complete = () => computer.report([{ available: true, observedAt: closedAt.toISOString(),
        server: 'coding-sessions', codingSessions: [], codingSessionsVerifiedComplete: true }], closedAt)
      await complete()
      await complete()
      await receipt()
      assert.deepEqual((await work()).sessionIds, [])
      assert.equal((await wakeKeys()).filter(key => key === `session:${body.sessionId}:1:closed`).length, 1)
      await assert.rejects(statusAccess())
    }, 'reviewer', 'review'))
}

for (const ordering of ['before failure', 'after failure', 'denied'] as const) {
  runDatabaseTest(`a first reviewer status retries only on a matching signed report (${ordering})`, () =>
    withDispatchedStart(async ({ body, commandId, computer, prisma, resumeFromWake, scope, seed, waitForReview }) => {
      const start = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
      assert.ok(start.ticketReviewKey)
      const key = start.ticketReviewKey
      const now = Date.now()
      const at = (offset: number) => new Date(now + offset)
      const report = (scan: Date, startId = commandId) => computer.report([{
        available: true, observedAt: scan.toISOString(), server: 'coding-sessions', codingSessions: [{
          agent: 'claude', localStartCommandId: startId, ownerKey: scope.ownerKey,
          root: 'nessie', sessionId: body.sessionId,
          status: 'waiting_for_input', title: 'Review complete', turn: 1, updatedAt: scan.toISOString(),
        }],
      }], scan)
      await report(at(-5_000))
      await computer.receipt(commandId, 'result_acknowledged', {
        success: true, content: [{ type: 'text', text: JSON.stringify(body) }],
      })
      await resumeFromWake()
      const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      const before = await work()
      const wake = () => prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: before.triggerId!,
        dedupeKey: `session:${body.sessionId}:1:waiting_for_input` } })
      const delivered = await wake()
      assert.equal(delivered.status, 'delivered')
      const readCode = ordering === 'denied' ? 'EXECUTOR_MCP_DENIED' : 'EXECUTOR_MCP_UNAVAILABLE'
      await waitForReview(key, { code: readCode, beforeReceipt: async () => {
        await computer.report([], at(-4_000))
        if (ordering !== 'after failure') await report(at(-3_000))
      } })
      assert.equal(deliveryReceipt.parse((await work()).deliveryReceipt).reviews?.[body.sessionId], undefined)
      // The original CTO worker is gone. The persisted command and queue claim drive recovery.
      await finishRuns(prisma, before.threadId)
      const retries = () => prisma.queueJob.findMany({ where: { topic: TICKET_REVIEW_STATUS_RETRY_TOPIC,
        payload: { path: ['organizationId'], equals: seed.organizationId } }, orderBy: { enqueuedAt: 'asc' } })
      const [job] = await retries()
      assert.ok(job)
      await prisma.queueJob.update({ where: { id: job.id }, data: { status: 'processing' } })
      const retry = (db = prisma) => retryTicketReviewStatus(db, { jobId: job.id, payload: job.payload,
        encryption: LANE_SECRET, humanAuthority: localFixtureAdmission(prisma) })
      const commands = () => prisma.executorCommand.count({ where: { binding: { ticketWorkId: scope.workId } } })
      if (ordering === 'after failure') {
        await assert.rejects(retry(), { name: 'QueueRetryAfterError' })
        await report(at(-3_000), randomUUID())
        await assert.rejects(retry(), { name: 'QueueRetryAfterError' })
        assert.equal(await commands(), 2)
        await report(at(-2_000))
      }
      if (ordering === 'denied') {
        await retry()
        assert.equal(await commands(), 2)
        assert.equal((await retries()).length, 1)
        assert.equal(deliveryReceipt.parse((await work()).deliveryReceipt).reviews?.[body.sessionId], undefined)
      } else {
        // Lose the recovery worker after it commits the retry command, then deliver its signed result.
        const stopped = prisma.$extends({ query: { executorCommand: { async findUnique({ args, query }) {
          if (args.where.id === job.id && args.select?.resultCiphertext) {
            throw new Error('fixture recovery worker stopped')
          }
          return query(args)
        } } } })
        await assert.rejects(retry(stopped as unknown as PrismaClient), /fixture recovery worker stopped/u)
        const replay = await computer.poll()
        assert.equal(replay?.commandId, job.id)
        const { args, owner } = ExecutorMcpCallPayloadSchema.parse(replay?.payload)
        assert.deepEqual(args, {
          server: 'coding-sessions', tool: 'session_status', arguments: { sessionId: body.sessionId },
        })
        assert.deepEqual(owner, { agentId: scope.agentId, actorUserId: scope.actorUserId, contextId: scope.contextId })
        await computer.receipt(job.id, 'accepted')
        await computer.receipt(job.id, 'started')
        const verdict = { sessionId: body.sessionId, agent: reviewer.provider, status: 'waiting_for_input', turn: 1,
          lastResult: { text: `APPROVED ${pullUrl} ${reviewedHead} ${key}`, providerModel: reviewer.model,
            subtype: 'success', isError: false, permissionDenials: [] } }
        await computer.receipt(job.id, 'result_acknowledged', {
          success: true, content: [{ type: 'text', text: JSON.stringify(verdict) }],
        })
        await retry()
        const completed = deliveryReceipt.parse((await work()).deliveryReceipt)
        assert.equal(completed.reviewKey, key)
        assert.equal(completed.reviewSessionId, body.sessionId)
        assert.deepEqual(Object.keys(completed.reviews ?? {}), [body.sessionId])
        assert.equal(completed.reviews?.[body.sessionId]?.head, reviewedHead)
        assert.equal(completed.reviews?.[body.sessionId]?.key, key)
        await report(at(-1_000))
        await report(at(-1_000))
        await retry()
        const [, successor] = await retries()
        assert.ok(successor)
        await prisma.queueJob.update({ where: { id: successor.id }, data: { status: 'processing' } })
        await retryTicketReviewStatus(prisma, { jobId: successor.id, payload: successor.payload,
          encryption: LANE_SECRET, humanAuthority: localFixtureAdmission(prisma) })
        assert.equal(await commands(), 3)
        assert.deepEqual(deliveryReceipt.parse((await work()).deliveryReceipt), completed)
      }
      assert.deepEqual(await wake(), delivered)
      assert.equal((await work()).wakeCount, before.wakeCount)
      assert.equal((await sessionJobs(prisma, scope.workId)).length, 1)
    }, 'reviewer', 'review-legacy'))
}

runDatabaseTest('a verified pre-ACK closure survives a later bridge disconnect', () =>
  withDispatchedStart(async ({ body, commandId, computer, prisma, scope, statusAccess }) => {
    const openAt = new Date()
    const observedAt = openAt.toISOString()
    await computer.report([{ available: true, server: 'coding-sessions', observedAt, codingSessions: [{
      agent: 'claude', localStartCommandId: commandId, ownerKey: scope.ownerKey, root: 'nessie', sessionId: body.sessionId,
      status: 'waiting_for_input', title: 'Review complete', turn: 1, updatedAt: observedAt,
    }] }], openAt)
    const closedAt = new Date(+openAt + 1_000)
    await computer.report([{ available: true, server: 'coding-sessions', observedAt: closedAt.toISOString(),
      codingSessions: [], codingSessionsVerifiedComplete: true }], closedAt)
    await computer.report([], new Date(+closedAt + 1_000))
    await computer.receipt(commandId, 'result_acknowledged', { success: false, code: 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME' })
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    assert.deepEqual(work.sessionIds, [])
    assert.equal(deliveryReceipt.parse(work.deliveryReceipt).reviewSessionId, undefined)
    assert.equal((await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })).ticketStartSessionId,
      body.sessionId)
    assert.deepEqual(await sessionJobs(prisma, scope.workId), [])
    await assert.rejects(statusAccess())
  }, 'reviewer', 'review'))

for (const source of ['heartbeat', 'paged inventory', 'heartbeat after upgrade', 'definite failure'] as const) {
  runDatabaseTest(`a conflicted pre-ACK reviewer pin settles through ${source} without admitting a replacement`, () =>
    withDispatchedStart(async ({ body, commandId, computer, prisma, scope, statusAccess }) => {
      const startedAt = Date.now()
      const at = (offset: number) => new Date(startedAt + offset)
      const replacement = randomUUID()
      const summary = (sessionId: string, scan: Date) => ({
        agent: 'claude' as const, localStartCommandId: commandId, ownerKey: scope.ownerKey,
        root: 'nessie', sessionId, status: 'waiting_for_input' as const,
        title: 'Review complete', turn: 1, updatedAt: scan.toISOString(),
      })
      const report = (sessionId: string, scan: Date, envelope = scan) => computer.report([{
        available: true, server: 'coding-sessions', observedAt: scan.toISOString(),
        codingSessions: [summary(sessionId, scan)],
      }], envelope)
      const work = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      const command = () => prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
      const assertUnsettled = async () => {
        const current = await work()
        assert.deepEqual(current.sessionIds, [])
        assert.equal(deliveryReceipt.parse(current.deliveryReceipt).reviewSessionId, undefined)
        assert.equal((await command()).ticketStartSessionId, null)
        assert.deepEqual(await sessionJobs(prisma, scope.workId), [])
        await assert.rejects(statusAccess())
      }
      await report(body.sessionId, at(0))
      await report(replacement, at(1_000), at(1_500))
      await report(body.sessionId, at(1_100), at(1_800))
      const failure = source === 'definite failure' ? 'coding_session_model_unavailable' : 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME'
      const receipt = () => computer.receipt(commandId, 'result_acknowledged', { success: false, code: failure })
      await receipt()
      await assertUnsettled()
      if (source === 'definite failure') {
        assert.equal(Object.hasOwn((await work()).sessionOrigins as object, 'pendingReviewerReport'), false)
        await report(body.sessionId, at(2_000))
        await assertUnsettled()
        return
      }
      await report(replacement, at(2_000), at(2_500))
      await assertUnsettled()
      await computer.inventory([summary(replacement, at(3_000))], at(3_000), at(3_000), at(3_000))
      await assertUnsettled()
      // The old inventory's managed read preceded the conflict. Native collection finished after it.
      const oldSession = summary(body.sessionId, at(0))
      await computer.inventory([oldSession], at(3_500), at(4_000), at(500))
      await assertUnsettled()
      await computer.inventory([oldSession], at(3_500), at(4_000), at(2_100))
      await assertUnsettled()
      // A legacy completion timestamp cannot demonstrate when its managed read began.
      await computer.inventory([oldSession], at(3_500), at(4_000))
      await assertUnsettled()
      // A queued heartbeat scan whose lower bound is still within the conflict cannot clear it either.
      await report(body.sessionId, at(2_100), at(4_500))
      await assertUnsettled()
      if (source === 'heartbeat after upgrade') {
        await prisma.$executeRaw`UPDATE agent_ticket_work SET session_origins =
          session_origins #- '{pendingReviewerReport,conflictThrough}' WHERE id = ${scope.workId}::uuid`
      }
      if (source === 'paged inventory') {
        await computer.inventory([summary(body.sessionId, at(5_000))], at(5_100), at(5_200), at(5_000))
      } else await report(body.sessionId, at(5_000), at(5_200))
      await receipt()
      const current = await work()
      assert.deepEqual(current.sessionIds, [body.sessionId])
      assert.equal(deliveryReceipt.parse(current.deliveryReceipt).reviewSessionId, body.sessionId)
      assert.equal((await command()).ticketStartSessionId, body.sessionId)
      assert.equal(Object.hasOwn(current.sessionOrigins as object, 'pendingReviewerReport'), false)
      assert.deepEqual((await sessionJobs(prisma, scope.workId)).map(job => job.idempotencyKey),
        [`session:${body.sessionId}:1:waiting_for_input`])
    }, 'reviewer', 'review'))
}

for (const ordering of ['report first', 'receipt first'] as const) {
  runDatabaseTest(`an interrupted launch recovers only from its original signed command proof (${ordering})`, () =>
    withDispatchedStart(async ({ body, commandId, computer, prisma, scope, successorStart, statusAccess }) => {
      const unknown = { code: 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME', success: false }
      const report = (start: string, ownerKey = scope.ownerKey) => {
        const observedAt = new Date().toISOString()
        return computer.report([{ available: true, server: 'coding-sessions', observedAt, codingSessions: [{
          sessionId: body.sessionId, ownerKey, localStartCommandId: start, updatedAt: observedAt,
          root: 'nessie', agent: 'claude', status: 'working', title: 'Renamed by the operator',
        }] }])
      }
      if (ordering === 'receipt first') {
        await computer.receipt(commandId, 'result_acknowledged', unknown)
        assert.equal((await successorStart('reviewer')).success, false)
        await assert.rejects(successorStart('implementer'), /fixture worker stopped after dispatch/u)
        await report(randomUUID())
        await assert.rejects(statusAccess())
        await report(commandId, `sha256:${'e'.repeat(64)}`)
        await assert.rejects(statusAccess())
        await report(commandId)
      } else {
        await report(commandId)
        await assert.rejects(statusAccess())
        await computer.receipt(commandId, 'result_acknowledged', unknown)
      }
      await statusAccess()
      await report(commandId)
      const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
      assert.deepEqual(work.sessionIds, [body.sessionId])
      assert.equal(ticketWorkSessionOriginsOf(work.sessionOrigins)[body.sessionId]?.role, 'reviewer')
      const original = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
      assert.equal(original.ticketStartSessionId, body.sessionId)
    }, 'reviewer'))
}

runDatabaseTest('signed inventory can settle an interrupted ticket start that already closed before a heartbeat', () =>
  withDispatchedStart(async ({ body, commandId, computer, prisma, scope, statusAccess, successorStart }) => {
    await computer.receipt(commandId, 'result_acknowledged', { code: 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME', success: false })
    await computer.inventory([{ sessionId: body.sessionId, ownerKey: scope.ownerKey, localStartCommandId: commandId,
      updatedAt: new Date().toISOString(), root: 'nessie', agent: 'claude', status: 'closed', title: 'Closed' }])
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })
    assert.deepEqual(work.sessionIds, [])
    assert.equal(ticketWorkSessionOriginsOf(work.sessionOrigins)[body.sessionId]?.role, 'reviewer')
    await assert.rejects(statusAccess())
    await assert.rejects(successorStart('reviewer'), /fixture worker stopped after dispatch/u)
  }, 'reviewer'))
