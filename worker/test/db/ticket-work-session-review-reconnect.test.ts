import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { executorCodingSessionOwnerKey, ticketWorkSessionOriginsOf, wakeAdoptedTicketSession } from '@nessie/executor-manage'
import {
  ExecutorMcpCallPayloadSchema, RunExecuteJobPayloadSchema,
  ticketWorkCodingSessionContext, TicketWorkSessionJobPayloadSchema,
} from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'

import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { dispatchTicketWorkSession } from '../../src/control/ticket-work-session-wake.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { prepareRunExecutorToolset } from '../../src/run/execute/run-setup-executor.js'
import { prepareTicketWorkRun } from '../../src/run/execute/ticket-work-standing-gate.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { deliveryReceipt } from '../../src/run/ticket-work-delivery.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { deleteLocalAppsLane, LANE_SECRET, localAppsToolPolicy, seedLocalAppsExecutor } from './executor-lane-fixture.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { sessionJobs } from './ticket-work-machines-fixture.js'
import { signedTicketComputer } from './ticket-work-start-proof-fixture.js'

runDatabaseTest('a reviewer wake spent while the Computer is unavailable delivers once on reconnect', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTicketWork(prisma)
  const executorId = randomUUID()
  const runIds: string[] = []
  try {
    const toolPolicy = { ...await localAppsToolPolicy(prisma, seed.organizationId), ticket_move: true }
    await prisma.agent.update({ where: { id: seed.agentId }, data: { toolPolicy } })
    await seedLocalAppsExecutor(prisma, seed.actorContext, {
      executorId, agentId: seed.agentId, organizationId: seed.organizationId, userId: seed.editorId,
      mcpServers: ['coding-sessions'], codingSessions: { ...CODING_FACTS, models: { claude: ['sonnet'] } },
    })
    const task = await newTask(prisma, seed)
    await move(prisma, seed, task.id, seed.columns.inProgress)
    await drainTicketJobs(prisma, seed, new Set())
    const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
    await finishRuns(prisma, work.threadId)
    const computer = await signedTicketComputer(prisma, executorId)
    const sessionId = randomUUID()
    const contextId = ticketWorkCodingSessionContext(work.policyId ?? work.id, task.id)
    const session = {
      agent: 'claude' as const, root: 'nessie', sessionId, status: 'waiting_for_input' as const, turn: 1,
      ownerKey: executorCodingSessionOwnerKey(executorId, {
        actorUserId: seed.editorId, agentId: seed.agentId, contextId,
      }),
    }
    const report = (now: Date) => computer.report([{
      available: true, server: 'coding-sessions', observedAt: now.toISOString(),
      codingSessions: [{ ...session, title: 'Review complete', updatedAt: now.toISOString() }],
    }], now)
    const now = Date.now()
    const at = (ms: number) => new Date(now + ms)
    await report(at(-4_000))
    await computer.report([], at(-3_000))

    // The signed start reconciliation is covered by the late-start suite. Install its exact
    // output and call the same wake producer after the pre-ACK report has disappeared.
    const reviewer = { provider: 'claude', model: 'sonnet', versionId: 'published-review-policy' } as const
    const pullUrl = 'https://github.com/example/project/pull/19'
    const receipt = { deliveryPolicy: reviewer, generation: 'a'.repeat(40), reviewKey: randomUUID(), reviewSessionId: sessionId }
    await prisma.$transaction(async tx => {
      await tx.agentTicketWork.update({ where: { id: work.id }, data: {
        pullRequestUrl: pullUrl, deliveryReceipt: receipt, sessionIds: [sessionId], sessionOrigins: {
          [sessionId]: {
            actorUserId: seed.editorId, contextId, executorId, role: 'reviewer', startedAt: at(-5_000).toISOString(),
          },
        },
      } })
      await wakeAdoptedTicketSession(tx, work, session)
    })

    const key = `session:${sessionId}:1:waiting_for_input`
    const jobs = () => sessionJobs(prisma, work.id)
    const delivery = () => prisma.agentTriggerDelivery.findFirstOrThrow({
      where: { triggerId: work.triggerId!, dedupeKey: key },
    })
    const wakeRows = () => prisma.message.count({ where: { threadId: work.threadId,
      metadata: { path: ['ticketWorkEvent', 'reason'], equals: 'session_turn_ended' } } })
    const runCount = () => prisma.run.count({ where: { ticketWorkId: work.id } })
    const initialRuns = await runCount()
    const dispatch = async (job: Awaited<ReturnType<typeof jobs>>[number]) => {
      await dispatchTicketWorkSession(prisma, TicketWorkSessionJobPayloadSchema.parse(job.payload), {
        humanAuthorityAdmission: localFixtureAdmission(prisma),
      })
      await prisma.queueJob.update({ where: { id: job.id }, data: { status: 'done' } })
    }
    const [first] = await jobs()
    assert.ok(first)
    await dispatch(first)
    const deferred = await delivery()
    assert.deepEqual([deferred.status, deferred.errorMessage], ['skipped', 'machine_offline'])
    assert.equal(await runCount(), initialRuns)
    assert.equal(await wakeRows(), 0)

    await report(at(-2_000))
    await report(at(-1_000))
    const [spent, resumed] = await jobs()
    assert.equal(spent?.id, first.id)
    assert.equal(spent?.idempotencyKey, null)
    assert.ok(resumed)
    assert.equal(resumed.idempotencyKey, key)
    await dispatch(resumed)
    await dispatch(resumed)
    await report(at(0))
    assert.deepEqual((await jobs()).map(job => job.id), [first.id, resumed.id])
    const delivered = await delivery()
    assert.deepEqual([delivered.id, delivered.status, delivered.errorMessage], [deferred.id, 'delivered', null])
    assert.equal(await runCount(), initialRuns + 1)
    assert.equal(await wakeRows(), 1)
    const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id, triggerDeliveryId: delivered.id } })
    runIds.push(run.id)
    const queued = await prisma.queueJob.findFirstOrThrow({ where: { runId: run.id, topic: 'run.execute' } })
    const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
    const context = await loadRunContext(prisma, payload)
    assert.ok(context)
    context.coreDocuments = [{ role: 'identity', markdown: 'Delivery reviewer: claude sonnet', versionId: reviewer.versionId }]
    const ticketWork = await prepareTicketWorkRun(prisma, { context, payload })
    assert.ok(ticketWork)
    await prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })

    // Answer only the encrypted status command generated by the resumed ticket run.
    const answering = prisma.$extends({ query: { executorCommand: { async findUnique({ args, query }) {
      if (args.select?.resultCiphertext && args.where.id) {
        const command = await prisma.executorCommand.findUniqueOrThrow({ where: { id: args.where.id } })
        await prisma.queueJob.update({ where: { id: command.queueJobId }, data: { status: 'processing' } })
        const envelope = await computer.poll()
        assert.equal(envelope?.commandId, command.id)
        const request = ExecutorMcpCallPayloadSchema.parse(envelope?.payload).args
        assert.equal(request.tool, 'session_status')
        assert.equal(request.arguments?.sessionId, sessionId)
        await computer.receipt(command.id, 'accepted')
        await computer.receipt(command.id, 'started')
        await computer.receipt(command.id, 'result_acknowledged', { success: true, content: [{ type: 'text',
          text: JSON.stringify({
            sessionId, agent: reviewer.provider, status: session.status, turn: session.turn,
            lastResult: { text: `APPROVED ${pullUrl} ${receipt.generation} ${receipt.reviewKey}`,
              providerModel: reviewer.model, subtype: 'success', isError: false, permissionDenials: [] },
          }),
        }] })
      }
      return query(args)
    } } } })
    const deps = { prisma: answering, humanAuthorityAdmission: localFixtureAdmission(prisma),
      atRestEncryptionKeyRing: LANE_SECRET, executorCommandEncryptionSecret: LANE_SECRET } as ExecutionDependencies
    const toolset = await prepareRunExecutorToolset(deps, {
      context, hostOutput: null, payload, ticketWork, toolPolicy,
    })
    const result = await toolset.dispatch('coding_session_wait', { role: 'reviewer' }, randomUUID())
    assert.equal(result.success, true, result.output)
    const linked = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    const review = deliveryReceipt.parse(linked.deliveryReceipt)
    assert.equal(review.reviewKey, receipt.reviewKey)
    assert.equal(review.reviewSessionId, sessionId)
    assert.equal(review.reviews?.[sessionId]?.key, receipt.reviewKey)
    assert.equal(review.reviews?.[sessionId]?.head, receipt.generation)
    assert.deepEqual(linked.sessionIds, [sessionId])
    assert.equal(ticketWorkSessionOriginsOf(linked.sessionOrigins)[sessionId]?.role, 'reviewer')
    assert.equal(await prisma.executorCommand.count({ where: { binding: { ticketWorkId: work.id } } }), 1)
  } finally {
    try {
      await deleteLocalAppsLane(prisma, { executorId, organizationId: seed.organizationId, runIds })
      await seed.cleanup()
    } finally { await prisma.$disconnect() }
  }
})
