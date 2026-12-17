import { assertRunAdmission } from '@nessie/db'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { privateAssignmentFixture } from '../../../packages/executor-manage/test/private-assignment-fixture.js'
import { resolveApprovalRequest } from '../../../api/src/services/approvals.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { persistRunCheckpoint } from '../../src/run/execute/checkpoint.js'
import { suspendRunForApproval, retrySetupCards } from '../../src/run/execute/approval-suspend.js'
import type { RunContext, ExecutionDependencies } from '../../src/run/execute/types.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { provisionOwner } from '../../src/run/dev-ticket-provision.js'

for (const outcome of ['approved', 'rejected'] as const) test('UOA autonomous setup ' + outcome,
  { skip: !process.env.DATABASE_URL }, async t => {
    const f = await privateAssignmentFixture()
    const { organizationId, ownerId, teamId, executorId: machineId, raw: prisma } = f
    const uoaIdentity = f.owner.actionContext.uoaIdentity!
    const catalog = await prisma.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
      name: 'nessie-t3-code', label: 'T3 Code', description: 'Ticket threads', protocol: 'http', authMethod: 'oauth2',
      createdBy: ownerId, defaultTransportConfig: {} } })
    t.after(async () => {
      await prisma.queueJob.deleteMany({ where: { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId } } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      if (catalog.count) await prisma.mcpCatalogEntry.delete({ where: { id: DEV_T3_CATALOG_ID } })
      await f.cleanup()
    })
    await prisma.executor.update({ where: { id: machineId }, data: { pairingTeamId: f.externalTeamId,
      status: 'online', pairingUoaIdentity: uoaIdentity, pairingOwnerUserId: ownerId } })
    await prisma.project.update({ where: { id: f.projectId }, data: { teamId } })
    const { id: projectId } = await prisma.project.create({ data: { organizationId, teamId, name: 'Dev' } })
    const board = await prisma.board.create({ data: { organizationId, projectId, name: 'All', position: 0 } })
    const agent = await prisma.agent.create({ data: { name: 'Engineer', organizationId, teamId } })
    const agentId = agent.id
    await prisma.agent.create({ data: { organizationId, name: 'Assistant', agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user', role: 'assistant', surfacePolicy: 'dm_only', systemManaged: true } })
    const channel = await prisma.channel.create({ data: { organizationId, teamId, projectId, label: 'Ticket',
      slug: randomUUID(), visibility: 'private' } })
    const channelId = channel.id
    await prisma.agentBinding.create({ data: { channelId, agentId } })
    const { id: threadId } = await prisma.thread.create({ data: { channelId, agentId } })
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
      scopeType: 'user', scopeId: ownerId, installedBy: ownerId, lifecycleState: 'active' } })
    const { id: environmentId } = await prisma.devEnvironment.create({ data: { organizationId, teamId, machineId,
      instanceId: instance.id } })
    await bindFixtureDevHost(prisma, environmentId, machineId)
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance,
      descriptors: [DEV_T3_GRANT],
      classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
    const entry = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
    await setAgentToolPolicyForRegistryEntry(prisma, { actorUserId: ownerId, actorTeamId: teamId, agentId,
      organizationId, toolRegistryEntryId: entry.id, enabled: true })
    const trigger = await prisma.agentTrigger.create({ data: { agentId, type: 'ticket_changed', enabled: true,
      status: 'active', targetChannelId: channelId, scopeProjectId: projectId, scopeBoardId: board.id,
      config: { boardId: board.id, onAssignment: true } } })
    const task = await prisma.task.create({ data: { organizationId, projectId, boardId: board.id,
      title: 'Install SDK', purpose: 'Test', assigneeAgentId: agentId } })
    const ownerOrigin = { organizationId, teamId, userId: ownerId, uoaIdentity }
    const work = await prisma.agentTicketWork.create({ data: { organizationId, projectId, taskId: task.id,
      agentId, threadId, triggerId: trigger.id, status: 'active', ownerOrigin } })
    const runId = randomUUID()
    const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorId: agentId, actorType: 'agent', roles: [] },
      tenant: { organizationId, teamId, projectId }, actionContext: { requestId: randomUUID(), purpose: 'ticket.work',
        agentId, runId, threadId, channelId, authorizerOrigin: ownerOrigin, ticketWorkId: work.id } })
    const content = 'Check the authorised SDK.'
    const { id: messageId } = await prisma.message.create({ data: { threadId, role: 'system', content,
      metadata: { ticketWorkKickoff: { workId: work.id, wakeNumber: 1,
        events: [{ reason: 'pickup', at: new Date().toISOString(), text: content }] } } } })
    const delivery = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id,
      status: 'delivered', source: 'assignment', launchRevision: trigger.launchRevision, deliveredAt: new Date() } })
    const run = await prisma.run.create({ data: { id: runId, agentId, threadId, ticketWorkId: work.id,
      triggerId: trigger.id, status: 'running', authorizationOrigin: actorContext, authorityCapturePending: false,
      triggerMessageId: messageId, triggerDeliveryId: delivery.id } })
    const consumedSources = createConsumedSourceSink()
    const context = { agent, boundAgentIds: [], run, task, channel: { ...channel, owningTeamId: teamId },
      consumedSources } as unknown as RunContext
    const name = 'dev_thread_provision'
    const args = { taskId: task.id, environmentId, machineId, component: 'java', version: '17', operation: 'install_sdk' }
    if (outcome === 'approved') {
      const { t3ConnectHost } = await prisma.executor.findUniqueOrThrow({ where: { id: machineId },
        select: { t3ConnectHost: true } })
      await prisma.executor.update({ where: { id: machineId },
        data: { t3ConnectHost: 'another-computer.example.test' } })
      try {
        await assert.rejects(provisionOwner(prisma, actorContext, agentId, args), /No authorised Computer owner/)
      } finally {
        await prisma.executor.update({ where: { id: machineId }, data: { t3ConnectHost } })
      }
    }
    const auth = { agentKind: 'shared' as const, allowedToolIds: new Set([name]),
      resolvedBuiltinToolIds: new Set([name]), projectDelegatedToolIds: new Set([name]),
      maySuspendForApproval: true, parentAgentId: null, toolPolicy: { [name]: true },
      resumeState: { actorContext, interactive: false, messageId } }
    const hooks = { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
      emitAudit: async () => undefined }
    const gate = await authorizeToolExecution(prisma, actorContext, context, name, args, randomUUID(), auth, hooks)
    if (gate.decision !== 'suspend') assert.fail(gate.decision)
    const approvalId = gate.approval.id
    await persistRunCheckpoint(prisma, { investigation: {}, agentId, organizationId, runId, threadId, taskId: task.id,
      basis: [], disclosureSources: [], generation: 1, note: 'Setup', reason: 'approval_required', rootMessageId: null, sources: [] })
    const checkpoint = await prisma.runCheckpoint.findFirstOrThrow({ where: { runId } })
    const deps = { prisma, realtimeTransport: { publishWs: async () => undefined, publishSse: async () => undefined },
      humanAuthorityAdmission: f.admission } as unknown as ExecutionDependencies
    const initial = RunExecuteJobPayloadSchema.parse({ actorContext, taskId: task.id, runId,
      threadId, agentId, messageId })
    await suspendRunForApproval(outcome === 'approved' ? { ...deps, humanAuthorityAdmission: undefined } : deps,
      initial, context, { approvalId, notice: gate.approval.notice, checkpointId: checkpoint.id, toolName: name,
        invocations: [], responseText: '' })
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'waiting_approval')
    assert.equal(await prisma.userAlert.count({ where: { approvalRequestId: approvalId, userId: ownerId } }), 1)
    const copies = () => prisma.message.count({ where: { thread: { channelId: { not: channelId },
      channel: { members: { some: { userId: ownerId } } } }, metadata: { path: ['approvalGate', 'approvalId'], equals: approvalId } } })
    assert.equal(await copies(), outcome === 'approved' ? 0 : 1)
    await retrySetupCards(deps)
    await retrySetupCards(deps)
    assert.equal(await copies(), 1)
    await assertRunAdmission(prisma, { runId, agentId, threadId })
    const decision = await resolveApprovalRequest(prisma, approvalId, f.owner, outcome, undefined, f.admission)
    assert.ok(decision && !('error' in decision), JSON.stringify(decision))
    const continued = await prisma.run.findFirst({ where: { continuationOfRunId: runId } })
    if (outcome === 'rejected') {
      assert.equal(continued, null)
      return
    }
    assert.ok(continued, (await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })).resolutionNote ?? 'not continued')
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: continued.id } } })
    const next = RunExecuteJobPayloadSchema.parse(job.payload)
    const call = next.preparedToolCalls![0]!
    assert.deepEqual(call.arguments, args)
    assert.equal(next.actorContext.actionContext.effectiveUserId, undefined)
    await prisma.run.update({ where: { id: continued.id }, data: { status: 'running' } })
    const resumed = { ...context, run: { ...continued, status: 'running' } } as unknown as RunContext
    const allowed = await authorizeToolExecution(prisma, next.actorContext, resumed, call.toolName, call.arguments,
      call.toolCallId, auth, hooks)
    if (allowed.decision !== 'allow') assert.fail(allowed.decision)
    const result = await runDevThread(name, allowed.executionArgs, { prisma, actorContext: next.actorContext,
      channel, consumedSources, agentId, run: continued } as unknown as BuiltinToolRuntimeContext)
    assert.match(JSON.stringify(result), /awaiting_operator_setup/)
  })
