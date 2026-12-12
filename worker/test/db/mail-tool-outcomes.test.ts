import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { withClients } from './clients-fixture.js'
import { runDatabaseTest } from './support.js'
import { makeContext } from '../../src/run/execute/completion-delivery.fixture.js'
import { restoreMailAutomationDeliveryState } from '../../src/run/execute/mail-automation-outcome.js'
import { CORRECTABLE_TOOL_FAILURE_EVENT, CORRECTABLE_TOOL_FAILURE_REVOKED_EVENT,
  recordToolEnd } from '../../src/run/execute/tool-events.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { createRunLoopLifecycle } from '../../src/run/execute/run-loop-lifecycle.js'
import type { RunInference } from '../../src/run/execute/run-inference.js'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'

runDatabaseTest('correctable tool outcomes commit beside their exact failed call and survive mail crash recovery', async () => {
  await withClients(async fixture => {
    const { prisma, agentId, organizationId } = fixture
    await fixture.grant('draft')
    await fixture.customerWrites('Dobrý den, can u help wiv this?')
    const run = await prisma.run.findFirstOrThrow({ where: { agentId } })
    const task = await prisma.task.findFirstOrThrow({ where: { runId: run.id } })
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: run.threadId }, include: { channel: true } })
    const base = makeContext()
    const context = { ...base, mailAutomation: true, agent: { ...base.agent, id: agentId },
      run: { ...base.run, id: run.id, threadId: thread.id },
      channel: { ...base.channel, ...thread.channel, organizationId }, task: { id: task.id } }
    const deps = { prisma, realtimeTransport: { publishWs: async () => undefined } } as unknown as ExecutionDependencies
    const input = { durationMs: 1, inputSummary: '{}', outputPreview: 'Use a listed capability.',
      startedAt: new Date(), success: false, toolName: 'tool_catalog', correctable: true as const }
    const lifecycle = createRunLoopLifecycle(deps, { actorContext: fixture.toolContext().actorContext } as never,
      context, { conversation: { reader: {} as never, watermark: null }, crashCheckpoint: {} as never,
        describeTool: {} as never, inference: {} as RunInference, invocationSink: [],
        normalizeToolName: name => name, steeringRequesterUserId: null,
        thinkingRecorder: { linkToolCall: async () => undefined } as never })
    await lifecycle.callbacks?.onToolCallEnd('tool_catalog', {}, input.outputPreview, 1, false, '{}',
      input.startedAt, undefined, undefined, 'catalog-correction', { correctable: true })
    assert.equal(context.mailAutomationToolFailed, undefined, 'discovery correction is not a failed mail action')
    const { id } = await prisma.toolCall.findFirstOrThrow({ where: { runId: run.id, toolName: 'tool_catalog' } })
    assert.equal((await prisma.toolCall.findUniqueOrThrow({ where: { id } })).success, false,
      'the correction stays in the durable failure history')
    const marker = await prisma.taskEvent.findUniqueOrThrow({ where: { id } })
    assert.equal(marker.eventType, CORRECTABLE_TOOL_FAILURE_EVENT)
    assert.deepEqual(marker.payload, { runId: run.id, toolCallId: id })
    // No in-memory delivery/failure flags survive this simulated process restart.
    const restored = { ...context }
    await restoreMailAutomationDeliveryState(deps, restored)
    assert.equal(restored.mailAutomationToolFailed, undefined)
    for (const tool of ['gmail_draft_create', 'gmail_draft_update']) {
      const result = await dispatchMailTool(tool, {}, { ...fixture.toolContext(), runContext: context }, '{}')
      assert.equal(result?.correctable, true)
      await lifecycle.callbacks?.onToolCallEnd(tool, {}, result!.output, 1, result!.success, '{}',
        new Date(), undefined, undefined, tool, { correctable: result!.correctable })
    }
    const afterDetours = { ...context }
    await restoreMailAutomationDeliveryState(deps, afterDetours)
    assert.equal(afterDetours.mailAutomationToolFailed, undefined,
      'provider-draft route corrections remain correctable after a crash without erasing failed calls')
    assert.equal(await prisma.toolCall.count({ where: { runId: run.id,
      toolName: { in: ['gmail_draft_create', 'gmail_draft_update'] }, success: false } }), 2)
    await recordToolEnd(deps, context, fixture.toolContext().actorContext,
      { ...input, toolCallRecordId: id, correctable: undefined, outputPreview: 'An action could not complete.' })
    const settled = { ...context }
    await restoreMailAutomationDeliveryState(deps, settled)
    assert.equal(settled.mailAutomationToolFailed, true,
      'an existing-record failure cannot inherit its earlier correction exemption after a crash')
    assert.equal((await prisma.taskEvent.findUniqueOrThrow({ where: { id } })).eventType,
      CORRECTABLE_TOOL_FAILURE_EVENT, 'the original correction audit stays intact')
    assert.ok(await prisma.taskEvent.findFirst({ where: { taskId: task.id,
      eventType: CORRECTABLE_TOOL_FAILURE_REVOKED_EVENT,
      payload: { path: ['toolCallId'], equals: id } } }))
    const failedId = await recordToolEnd(deps, context, fixture.toolContext().actorContext,
      { ...input, toolName: 'mailbox_mark_read', outputPreview: 'The mailbox disconnected.', correctable: undefined })
    await prisma.taskEvent.create({ data: { taskId: task.id, eventType: CORRECTABLE_TOOL_FAILURE_EVENT,
      payload: { runId: randomUUID(), toolCallId: failedId } } })
    const failed = { ...context }
    await restoreMailAutomationDeliveryState(deps, failed)
    assert.equal(failed.mailAutomationToolFailed, true,
      'a foreign-run correction cannot suppress an actual action failure')
    assert.equal(failed.mailAutomationNeedsAttention, true)
    const callsBefore = await prisma.toolCall.count({ where: { runId: run.id } })
    await assert.rejects(recordToolEnd(deps, { ...context, task: { id: randomUUID() } },
      fixture.toolContext().actorContext, input))
    assert.equal(await prisma.toolCall.count({ where: { runId: run.id } }), callsBefore,
      'a classification write failure rolls back its ToolCall instead of leaving an unclassified correction')
  })
})
