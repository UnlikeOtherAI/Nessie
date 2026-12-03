import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { assertRunAdmission } from '@nessie/db'
import { persistRunCheckpoint } from './execute/checkpoint.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { extendGenericWorkerAssignment } from './generic-worker-continuation.js'
import { runWorkerReportTool } from './generic-worker-result.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('worker receipt records exact persisted fixture effects and rejects another assignment evidence', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  let browserOwnerId: string | undefined
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Generic worker receipt fixture' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Worker fixture' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Worker team' } })
    const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id, teamId: team.id,
      label: 'Worker assignment', slug: `worker-${randomUUID()}` } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Before effect' } })
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Fixture worker', teamId: team.id } })
    const worker = await prisma.agent.create({ data: { organizationId, name: 'Child fixture worker',
      teamId: team.id, parentAgentId: agent.id } })
    const trigger = await prisma.message.create({ data: { threadId: thread.id, role: 'system', content: 'Rename fixture thread.' } })
    const rule = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'event' } })
    const delivery = await prisma.agentTriggerDelivery.create({
      data: { triggerId: rule.id, source: 'event', status: 'delivered' },
    })
    const root = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running',
      triggerId: rule.id, triggerDeliveryId: delivery.id } })
    await assertRunAdmission(prisma, { runId: root.id, agentId: agent.id, threadId: thread.id })
    const child = await prisma.run.create({ data: { agentId: worker.id, threadId: thread.id, status: 'running',
      delegationRootRunId: root.id, delegationDepth: 1, triggerMessageId: trigger.id } })
    const assignment = await prisma.agentDelegation.create({ data: {
      organizationId, rootRunId: root.id, parentRunId: root.id, coordinatorAgentId: agent.id,
      targetAgentId: worker.id, targetRunId: child.id, returnThreadId: thread.id, kind: 'temporary',
      status: 'working', correlationKey: randomUUID(), depth: 1, brief: 'Rename fixture thread', actorContext: { actor: { actorType: 'agent', actorId: agent.id },
        tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID() } },
      workerAssignment: { version: 1, task: 'Rename the thread to Připraveno.', capabilityIds: ['channels'],
        expectedOutput: 'Exact persisted title and tool receipt', authorityAgentId: agent.id,
        executionIdentity: 'temporary_agent', model: { version: 1, lane: 'cloud', provider: 'openai',
          model: 'fixture-model', effort: 'high' } },
    } })
    await prisma.run.update({ where: { id: child.id }, data: { delegationInvocationId: assignment.id } })
    await assertRunAdmission(prisma, { runId: child.id, agentId: worker.id, threadId: thread.id })
    const call = await prisma.toolCall.create({ data: { runId: child.id, agentId: worker.id,
      toolName: 'fixture_thread_rename', inputSummary: 'Připraveno', startedAt: new Date() } })
    // A real database effect precedes the persisted dispatch receipt. This is
    // fixture-effect proof, not a real-provider or model-selection evaluation.
    await prisma.thread.update({ where: { id: thread.id }, data: { title: 'Připraveno' } })
    await prisma.toolCall.update({ where: { id: call.id }, data: { endedAt: new Date(), success: true,
      outputPreview: JSON.stringify({ threadId: thread.id, title: 'Připraveno' }) } })
    const consumedSources = createConsumedSourceSink()
    const context = { prisma, agentId: worker.id, channel, consumedSources,
      run: { id: child.id, threadId: thread.id, messageId: randomUUID() } } as unknown as BuiltinToolRuntimeContext
    await runWorkerReportTool(context, { version: 1, state: 'complete', summary: 'Title persisted: Připraveno.',
      evidence: [{ kind: 'tool_call', id: call.id }] })
    const stored = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    const receipt = stored.workerResult as { state: string; evidence: { id: string }[];
      provenance: { runId: string; rootRunId: string }; usage: unknown[] }
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: thread.id } })).title, 'Připraveno')
    assert.equal(receipt.state, 'complete')
    assert.equal(receipt.evidence[0]!.id, call.id)
    assert.equal(receipt.provenance.runId, child.id)
    assert.equal(receipt.provenance.rootRunId, root.id)
    assert.deepEqual(receipt.usage, [])
    const foreign = await prisma.toolCall.create({ data: { runId: root.id, agentId: agent.id,
      toolName: 'fixture_other_assignment', inputSummary: '', startedAt: new Date(), endedAt: new Date(), success: true } })
    await assert.rejects(runWorkerReportTool(context, { version: 1, state: 'complete', summary: 'Forged effect.',
      evidence: [{ kind: 'tool_call', id: foreign.id }] }), /unavailable in this assignment/)
    assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })).resultText,
      'Title persisted: Připraveno.')
    const request = await runWorkerReportTool(context, { version: 1, state: 'needs_capability',
      summary: 'Need the permitted document capability.', evidence: [], missingCapabilityIds: ['knowledge'] })
    assert.deepEqual(request.pendingInput, { workerAssignmentId: assignment.id })
    await prisma.run.update({ where: { id: child.id }, data: { status: 'waiting_input' } })
    await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { status: 'awaiting_input' } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id,
      agentId: worker.id, runId: child.id, title: 'Rename fixture thread' } })
    await persistRunCheckpoint(prisma, {
      organizationId, runId: child.id, agentId: worker.id, taskId: task.id, threadId: thread.id,
      reason: 'capability_required', generation: 1, rootMessageId: null, note: 'Same assignment working state.',
      sources: [], investigation: {}, basis: consumedSources.list(),
      disclosureSources: consumedSources.privateConversationSources(),
    })
    const owner = await prisma.user.create({ data: { email: `worker-browser-${randomUUID()}@example.test`,
      displayName: 'Unbound local fixture owner' } })
    browserOwnerId = owner.id
    const connection = await prisma.cloudBrowserConnection.create({ data: { organizationId,
      scope: 'organization', createdByUserId: owner.id, apiKeyRef: 'fixture-not-a-secret' } })
    const browser = await prisma.cloudBrowser.create({ data: { organizationId, connectionId: connection.id,
      sessionKind: 'private', status: 'active', expiresAt: new Date(Date.now() + 60_000) } })
    const originGate = { authenticatedOrigins: ['https://form.example.test'],
      currentUrl: 'https://form.example.test/approved', touchedAuthenticated: true }
    const browserSession = await prisma.cloudBrowserSession.create({ data: { organizationId,
      browserId: browser.id, runId: child.id, agentId: worker.id, threadId: thread.id,
      sessionKind: 'private', status: 'active', expiresAt: new Date(Date.now() + 60_000),
      originGate, tabHandles: { 'form-target': 'tab_fixture1' }, selectedTargetId: 'form-target' } })
    const parentContext = { ...context, agentId: agent.id,
      run: { id: root.id, threadId: thread.id, messageId: trigger.id } } as BuiltinToolRuntimeContext
    const resumed = await extendGenericWorkerAssignment(parentContext, {
      assignmentId: assignment.id, capabilityIds: ['knowledge'],
    })
    const continued = JSON.parse(resumed.outputPreview) as { runId: string }
    const after = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    assert.equal(after.targetRunId, continued.runId)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: continued.runId } })).continuationOfRunId, child.id)
    const consumedCheckpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: child.id } })
    assert.equal(consumedCheckpoint.consumedByRunId, continued.runId)
    const resumedSession = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: browserSession.id } })
    assert.equal(resumedSession.runId, continued.runId)
    assert.equal(resumedSession.browserId, browser.id)
    assert.equal(resumedSession.agentId, worker.id)
    assert.deepEqual(resumedSession.originGate, originGate)
    assert.deepEqual(resumedSession.tabHandles, { 'form-target': 'tab_fixture1' })
    assert.equal(resumedSession.selectedTargetId, 'form-target')
    assert.deepEqual((after.workerAssignment as { capabilityIds: string[] }).capabilityIds, ['channels', 'knowledge'])
    await assert.rejects(extendGenericWorkerAssignment(parentContext, {
      assignmentId: assignment.id, capabilityIds: ['knowledge'],
    }), /parked needs_capability/)
    await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { status: 'cancelled' } })
    await assert.rejects(runWorkerReportTool(context, { version: 1, state: 'partial', summary: 'Late report.', evidence: [] }))
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    if (browserOwnerId) await prisma.user.deleteMany({ where: { id: browserOwnerId } })
    await prisma.$disconnect()
  }
})
