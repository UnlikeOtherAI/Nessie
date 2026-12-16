import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { MockScenario } from '@nessie/mock-llm'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
// The parent is on the organisation's models with no plan saved, so it runs on the deployment's model.
process.env['NESSIE_MODEL_NAME'] = 'parent-selected-model'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('generic worker executes a real effect and returns its scoped receipt to the parent', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.' }] })
  let reportedToolId: string | undefined
  let scheduledProviderCallId: string | undefined
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    if (isMain) {
      const result = messages.find(message => message.role === 'tool' && message.toolCallId === scheduledProviderCallId)
      const receipt = result?.content?.match(/\[Persisted successful tool_call id: ([a-f0-9-]+)\]/)?.[1]
      const report = scenario.turns.flatMap(turn => turn.toolCalls ?? []).find(call => call.toolName === 'worker_report')
      if (receipt && report) {
        reportedToolId = receipt
        report.arguments['evidence'] = [{ kind: 'tool_call', id: receipt }]
      }
    }
    return scenario
  } })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'generic-worker-pipeline')
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: {
      agentKind: 'shared', delegationMode: 'none', visibility: 'team', effort: 'high', contextStrategy: 'agent_managed',
    } })
    const seeded = await seedRun(prisma, scope, 'Hele nastav připomínku, dík. Samej task, žádný další pomocníci.')
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const call = (toolName: string, args: Record<string, unknown>) => ({ text: '', latencyMs: 0,
      toolCalls: [{ toolCallId: randomUUID(), toolName, arguments: args }],
      usage: { inputTokens: 100, outputTokens: 20 } })
    const answer = (text: string) => Array.from({ length: 8 }, () => ({ text, latencyMs: 0,
      usage: { inputTokens: 100, outputTokens: 20 } }))
    const execute = async (runId: string, turns: unknown[]) => {
      scenario = parseScenario({ name: `worker-${runId}`, turns })
      const queued = await prisma.queueJob.findFirstOrThrow({ where: {
        topic: 'run.execute', payload: { path: ['runId'], equals: runId },
      } })
      await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(queued.payload),
        { attempt: 1, maxAttempts: 3 })
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'completed')
    }
    await pipeline.enqueueRun(seeded.payload)
    await execute(seeded.runId, [call('tool_catalog', { action: 'load', operationIds: ['spawn_subtask'] }),
      call('spawn_subtask', { task: 'Nastav přesně jednu připomínku na 2031-01-01 a vrať doklad.',
        capabilityIds: ['scheduling'], expectedOutput: 'Exact persisted reminder and scoped receipt' }),
      ...answer('The helper is preparing the reminder.')])
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })).goalOwnerId, null)
    assert.equal(await prisma.outcomeJob.count({ where: { organizationId: scope.organizationId } }), 0,
      'an ordinary useful worker request never creates an implicit Goal owner')
    await sweepAgentDelegations(prisma)
    const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: seeded.runId } })
    assert(assignment.targetRunId)
    const admitted = assignment.workerAssignment as { model: { model: string; provider: string; effort: string };
      task: string }
    assert.equal(admitted.model.model, 'parent-selected-model')
    assert.equal(admitted.model.provider, 'openai')
    const admittedRun = await prisma.run.findUniqueOrThrow({ where: { id: assignment.targetRunId } })
    assert.equal(admittedRun.contextStrategy, 'agent_managed')
    assert.equal(admittedRun.contextPolicyRevision, 'agent-managed:1')
    assert.equal(admitted.model.effort, 'high')
    assert.equal(admitted.task, 'Nastav přesně jednu připomínku na 2031-01-01 a vrať doklad.')
    await prisma.agent.update({ where: { id: assignment.targetAgentId },
      data: { model: 'edited-after-admission', provider: 'openai', effort: 'none', contextStrategy: 'standard' } })
    const scheduleCall = call('schedule_task', { name: 'Generic worker reminder', instructions: 'Post the fixture reminder.',
      schedule: { at: '2031-01-01T09:00:00Z', kind: 'once' } })
    scheduledProviderCallId = scheduleCall.toolCalls[0]!.toolCallId
    await execute(assignment.targetRunId, [call('tool_catalog', { action: 'list' }),
      { ...call('tool_catalog', { action: 'list' }), toolCalls: Array.from({ length: 20 }, (_, cursor) =>
        call('tool_catalog', { action: 'list', cursor, limit: 1 }).toolCalls[0]) },
      call('tool_catalog', { action: 'open', capabilityId: 'conversation' }),
      call('tool_catalog', { action: 'load', operationIds: ['schedule_task', 'worker_report'] }),
      scheduleCall,
      call('worker_report', { version: 1, state: 'complete', summary: 'One reminder persisted.',
        evidence: [{ kind: 'run', id: assignment.targetRunId }] }), ...answer('One reminder persisted.')])
    const discovery = await prisma.toolCall.findFirstOrThrow({ where: { runId: assignment.targetRunId,
      toolName: 'tool_catalog' }, orderBy: { startedAt: 'asc' } })
    const discovered = JSON.parse(discovery.outputPreview ?? '{}') as { capabilities: { id: string }[] }
    assert(discovered.capabilities.some(entry => entry.id === 'scheduling'))
    assert(discovered.capabilities.every(entry => ['scheduling', 'agents', 'working-context', 'conversation'].includes(entry.id)),
      'worker discovery must not expose an unrelated parent capability')
    const catalogCalls = await prisma.toolCall.findMany({ where: { runId: assignment.targetRunId,
      toolName: 'tool_catalog' } })
    const conversation = catalogCalls.map(entry => JSON.parse(entry.outputPreview ?? '{}') as {
      capabilityId?: string; operations?: { id: string }[]
    }).find(entry => entry.capabilityId === 'conversation')
    assert(conversation, 'restricted workers can discover the intrinsic feedback tool')
    assert.deepEqual(conversation.operations?.map(entry => entry.id), ['system_tool_feedback'],
      'intrinsic feedback must not expose unrelated conversation operations')
    // The worker also has an admission trigger for the delegated run itself.
    const effects = await prisma.agentTrigger.findMany({ where: {
      agentId: assignment.targetAgentId, type: 'scheduled',
    } })
    assert.equal(effects.length, 1, 'the worker must create exactly one actual fixture reminder')
    const stored = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    const receipt = stored.workerResult as { state: string; summary: string;
      evidence: Array<{ kind: string; id: string }>;
      provenance: { runId: string };
      usage: Array<{ invocationCount: number }> }
    assert.equal(receipt.state, 'complete')
    assert.equal(receipt.summary, 'One reminder persisted.')
    assert.ok(reportedToolId, 'the provider must receive a successful persisted receipt without a database lookup')
    assert.deepEqual(receipt.evidence, [{ kind: 'tool_call', id: reportedToolId }])
    assert.equal((await prisma.toolCall.findUniqueOrThrow({ where: { id: reportedToolId } })).toolName, 'schedule_task')
    assert.equal(receipt.provenance.runId, assignment.targetRunId)
    assert(receipt.usage.length > 0, 'usage must come from physical provider ledger rows')
    await sweepAgentDelegations(prisma)
    const returned = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: seeded.runId } })
    assert.equal(returned.agentId, scope.agentId)
    assert.equal(returned.goalBudgetRootRunId, seeded.runId)
    assert((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })).deliveredAt)
    const usage = await prisma.tokenLedgerEvent.findMany({ where: { runId: assignment.targetRunId },
      select: { provider: true, model: true, metadata: true } })
    assert(usage.length > 0)
    const returnedReceipt = (await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } }))
      .workerResult as { usage: Array<{ invocationCount: number }>; retainedEvidence: Array<{
        evidenceId: string; runId: string; contextKey: string
      }>; retainedEvidenceCount: number }
    assert.equal(returnedReceipt.usage.reduce((count, row) => count + row.invocationCount, 0), usage.length,
      'returned usage includes the entire ended worker')
    assert(returnedReceipt.retainedEvidence.length > 0 && returnedReceipt.retainedEvidence.length <= 16)
    assert(returnedReceipt.retainedEvidenceCount >= returnedReceipt.retainedEvidence.length)
    const queuedReturn = await prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'run.execute', payload: { path: ['runId'], equals: returned.id },
    } })
    const returnedPayload = RunExecuteJobPayloadSchema.parse(queuedReturn.payload)
    const { loadRunContext } = await import('../../src/run/execute/run-context.js')
    const { createWorkerHumanAuthority } = await import('../../src/run/human-authority.js')
    await createWorkerHumanAuthority(pipeline.deps, returnedPayload.actorContext)()
    const parentContext = await loadRunContext(prisma, returnedPayload)
    assert(parentContext)
    const { readReturnedWorkerEvidence, listReturnedWorkerEvidence } =
      await import('../../src/run/execute/returned-worker-evidence.js')
    const { authorizeContextSources } = await import('../../src/run/execute/context-source-authority.js')
    const evidenceId = returnedReceipt.retainedEvidence[0]!.evidenceId
    const readInput = { deps: pipeline.deps, payload: returnedPayload, context: parentContext,
      assignmentId: assignment.id, evidenceId, authorize: (receipts: Parameters<typeof authorizeContextSources>[3]) =>
        authorizeContextSources(pipeline.deps, returnedPayload, parentContext, receipts) }
    assert.equal(typeof await readReturnedWorkerEvidence(readInput), 'object')
    assert(returnedReceipt.retainedEvidenceCount > 16, 'real worker tool exchanges exceed the compact hint')
    const directoryIds: string[] = []
    let cursor: string | undefined
    do {
      const page = await listReturnedWorkerEvidence({ ...readInput, cursor, limit: 16 })
      assert(page.refs.length <= 16)
      assert.equal(page.count, page.refs.length)
      assert.equal(page.countScope, 'page')
      directoryIds.push(...page.refs)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    assert.equal(new Set(directoryIds).size, returnedReceipt.retainedEvidenceCount)
    const earlierId = directoryIds.find(id => !returnedReceipt.retainedEvidence.some(ref => ref.evidenceId === id))
    assert(earlierId, 'bounded directory exposes an earlier original omitted from the compact hint')
    const earlierContent = await readReturnedWorkerEvidence({ ...readInput, evidenceId: earlierId })
    const earlierRow = await prisma.runContextEvidence.findUniqueOrThrow({ where: { id: earlierId } })
    const { gunzipSync } = await import('node:zlib')
    assert.deepEqual(earlierContent, JSON.parse(gunzipSync(earlierRow.payload).toString('utf8')),
      'retrieval after bounded hint truncation returns the exact independent archived bytes')
    const childRun = await prisma.run.findUniqueOrThrow({ where: { id: assignment.targetRunId! } })
    const priorPhysical = await prisma.run.create({ data: { agentId: childRun.agentId,
      threadId: childRun.threadId, delegationInvocationId: assignment.id, status: 'completed' } })
    const originalArchive = await prisma.runContextEvidence.findUniqueOrThrow({ where: { id: earlierId } })
    const priorArchive = await prisma.runContextEvidence.create({ data: {
      runId: priorPhysical.id, contextKey: 'root', payload: originalArchive.payload,
      sources: originalArchive.sources!, contentHash: originalArchive.contentHash,
      bytes: originalArchive.bytes, metadataBytes: originalArchive.metadataBytes } })
    assert.equal(typeof await readReturnedWorkerEvidence({ ...readInput, evidenceId: priorArchive.id }), 'object')
    const ledgerRow = await prisma.tokenLedgerEvent.findFirstOrThrow({ where: { runId: childRun.id } })
    const ledgerData = { ...ledgerRow, id: randomUUID() }
    await prisma.tokenLedgerEvent.create({ data: { ...ledgerData, runId: priorPhysical.id,
      inferenceInvocationId: randomUUID(), metadata: ledgerData.metadata! } })
    const { workerReceiptPlatformDetails } = await import('../../src/run/worker-receipt-platform.js')
    const refreshed = await prisma.$transaction(tx => workerReceiptPlatformDetails(tx, childRun.id,
      assignment.id, returnedPayload.actorContext.tenant.teamId))
    const groupedUsage = refreshed.usage as Array<{ invocationCount: number }>
    assert.equal(groupedUsage.reduce((count, row) => count + row.invocationCount, 0), usage.length + 1,
      'usage includes earlier physical runs without including peer assignments')
    assert.equal(refreshed.retainedEvidenceCount, returnedReceipt.retainedEvidenceCount + 1,
      'assignment archives include earlier physical runs rather than only the latest target')
    const otherProject = await prisma.project.create({ data: {
      organizationId: scope.organizationId, name: 'Other team fixture' } })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
    const otherChannel = await prisma.channel.create({ data: {
      organizationId: scope.organizationId, projectId: otherProject.id, teamId: otherTeam.id,
      label: 'Other team', slug: `other-${randomUUID()}` } })
    const otherThread = await prisma.thread.create({ data: { channelId: otherChannel.id } })
    await prisma.run.update({ where: { id: priorPhysical.id }, data: { threadId: otherThread.id } })
    await assert.rejects(readReturnedWorkerEvidence({ ...readInput, evidenceId: priorArchive.id }),
      /absent from this assignment/)
    const scoped = await prisma.$transaction(tx => workerReceiptPlatformDetails(tx, childRun.id,
      assignment.id, returnedPayload.actorContext.tenant.teamId))
    assert.equal(scoped.retainedEvidenceCount, returnedReceipt.retainedEvidenceCount,
      'current team scope excludes an earlier physical run moved to another team')
    assert.equal((scoped.usage as Array<{ invocationCount: number }>).reduce(
      (count, row) => count + row.invocationCount, 0), usage.length)
    await assert.rejects(listReturnedWorkerEvidence({ ...readInput, cursor: randomUUID() }), /outside this admitted/)

    await assert.rejects(readReturnedWorkerEvidence({ ...readInput, evidenceId: randomUUID() }),
      /absent from this assignment/)
    await assert.rejects(readReturnedWorkerEvidence({ ...readInput, assignmentId: randomUUID() }), /unavailable/)
    await assert.rejects(readReturnedWorkerEvidence({ ...readInput, payload: { ...returnedPayload,
      actorContext: { ...returnedPayload.actorContext, tenant: { ...returnedPayload.actorContext.tenant,
        teamId: randomUUID() as typeof returnedPayload.actorContext.tenant.teamId } } } }), /selected team changed/)
    const taskUsage = usage.filter(row => !(row.metadata as { utilityPurpose?: string } | null)?.utilityPurpose)
    assert(taskUsage.length > 0, 'the task itself must have physical provider usage')
    assert(taskUsage.every(row => row.provider === 'openai' && row.model === 'parent-selected-model'))
    for (const row of taskUsage) {
      const wire = (row.metadata as { providerWire: { model: string; reasoningEffort: string } }).providerWire
      assert.equal(wire.model, 'parent-selected-model')
      assert.equal(wire.reasoningEffort, 'high', 'the transport uses admitted effort after settings change')
    }
    const { readContextView } = await import('../../src/run/execute/context-state-store.js')
    const workerView = await readContextView(prisma, assignment.targetRunId)
    assert.equal(workerView?.manifest.strategy, 'agent_managed')
    assert.equal(workerView?.manifest.policyRevision, admittedRun.contextPolicyRevision)
    for (const row of usage.filter(row => row.model !== 'parent-selected-model')) {
      assert.equal((row.metadata as { utilityPurpose?: string } | null)?.utilityPurpose, 'follow_up_review')
    }
    const ready = 'The reminder is scheduled. See [the receipt](https://example.test/evidence).'
    assert.equal(returnedPayload.interactive, false)
    await prisma.channelMember.updateMany({ where: { channelId: scope.channelId, userId: scope.userId },
      data: { muted: true } })
    await execute(returned.id, answer(ready))
    const replies = await prisma.message.findMany({ where: { threadId: seeded.threadId, role: 'assistant' } })
    assert.deepEqual(replies.map(row => [row.content, row.rootMessageId]), [[ready, seeded.messageId]])
    const notification = await prisma.queueJob.findUniqueOrThrow({
      where: { idempotencyKey: `push:reply:${seeded.runId}` },
    })
    assert.deepEqual((notification.payload as { recipientUserIds: string[] }).recipientUserIds, [scope.userId])
    const sameRun = await prisma.run.create({ data: { agentId: scope.agentId, threadId: seeded.threadId,
      status: 'completed', delegationRootRunId: seeded.runId, goalBudgetRootRunId: seeded.runId } })
    const same = await prisma.agentDelegation.create({ data: {
      organizationId: scope.organizationId, rootRunId: seeded.runId, parentRunId: seeded.runId,
      coordinatorAgentId: scope.agentId, targetAgentId: scope.agentId, targetRunId: sameRun.id,
      returnThreadId: seeded.threadId, kind: 'temporary', status: 'completed', correlationKey: randomUUID(),
      depth: 1, brief: 'Same-principal UI projection fixture', actorContext: seeded.payload.actorContext,
      workerAssignment: { ...(assignment.workerAssignment as object), authorityAgentId: scope.agentId,
        executionIdentity: 'same_principal', task: 'Read the permitted account and return a partial receipt.' },
      workerResult: { version: 1, state: 'partial', summary: 'Partial fixture receipt.', evidence: [] },
    } })
    const { loadAgentSpecialistGraph } = await import('@nessie/team-admin')
    const graph = await loadAgentSpecialistGraph(prisma, seeded.payload.actorContext, scope.agentId,
      { rootRunId: seeded.runId })
    assert.equal(graph.nodes.find(node => node.agentId === assignment.targetAgentId)?.model, 'parent-selected-model',
      'worker graph model describes admitted execution rather than mutable settings')
    assert.equal(graph.nodes.filter(node => node.agentId === scope.agentId).length, 1)
    assert.equal(graph.nodes.find(node => node.agentId === scope.agentId)?.runId, seeded.runId,
      'a same-principal helper cannot replace the coordinator node run')
    assert(graph.edges.every(edge => edge.coordinatorAgentId !== edge.specialistAgentId))
    const projected = graph.assignments.find(row => row.invocationId === same.id)
    assert.equal(projected?.worker?.resultState, 'partial')
    assert.equal(projected?.runId, sameRun.id)
    await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { status: 'working' } })
    const working = await loadAgentSpecialistGraph(prisma, seeded.payload.actorContext, scope.agentId,
      { rootRunId: seeded.runId })
    assert.equal(working.assignments.find(row => row.invocationId === assignment.id)?.worker?.resultState, null,
      'a model report cannot display completion before physical worker settlement')
    await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { status: 'failed' } })
    const failed = await loadAgentSpecialistGraph(prisma, seeded.payload.actorContext, scope.agentId,
      { rootRunId: seeded.runId })
    assert.equal(failed.assignments.find(row => row.invocationId === assignment.id)?.worker?.resultState, 'blocked')
  } finally {
    const runs = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } },
      select: { id: true } })
    await cleanupScope(prisma, pipeline.pool, scope, runs.map(run => run.id))
    await pipeline.stop()
    await server.close()
  }
})
