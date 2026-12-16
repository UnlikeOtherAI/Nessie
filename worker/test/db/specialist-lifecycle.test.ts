import { admitGenericWorkerContext, genericWorkerOperationIds } from '../../src/run/generic-worker-assignment.js'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { cancelAgentDelegations } from '@nessie/team-admin'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { admitDelegationRun } from '../../src/run/delegation/admission.js'
import { delegationBudgetState } from '../../src/run/delegation/budget.js'
import { extendGenericWorkerAssignment } from '../../src/run/generic-worker-continuation.js'
import { runWorkerReportTool } from '../../src/run/generic-worker-result.js'
import { runSpawnSubtaskTool } from '../../src/run/subtask-tools.js'
import { runTicketCreateTool } from '../../src/run/pa-tools/tickets.js'
import { isPersonalAssistantPresenceRun, resolveAgentTools } from '../../src/run/tool-policy.js'
import { assertPersonalAssistantPresenceRunPlacement } from '../../src/run/execute/personal-assistant-presence-placement.js'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertPrivateAgentExecutionPlacement } from '../../src/run/execute/private-agent-placement.js'
import { specialistFixture } from './specialist-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

runDatabaseTest('specialists preserve models, private source lineage, dependency order and one durable fan-in', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const librarian = await f.addSpecialist('Librarian')
    const planner = await f.addSpecialist('Planner')
    f.context.consumedSources!.add({ scopeType: 'channel', scopeId: f.team.channelId })
    f.context.consumedSources!.addPrivateConversationSource({
      sourceChannelId: f.team.channelId, sourceAuthorUserId: f.team.ownerId,
    })
    const research = await f.delegate(librarian.id)
    const plan = await f.delegate(planner.id, f.context, [research.id])
    await Promise.all([sweepAgentDelegations(prisma), sweepAgentDelegations(prisma)])
    assert.equal(await prisma.run.count({ where: { delegationInvocationId: research.id } }), 1)
    assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: plan.id } })).targetRunId, null)
    const researcher = await f.childContext(research)
    assert.notEqual(researcher.run.threadId, f.team.threadId)
    assert.notEqual(researcher.channel.id, f.team.channelId)
    assert.equal(researcher.actorContext.actor.actorId, f.team.ownerId)
    assert.equal(researcher.actorContext.actionContext.effectiveUserId, f.team.ownerId)
    assert.equal(researcher.run.interactive, false)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: librarian.id } })).model, 'economical-specialist')
    const brief = await prisma.message.findUniqueOrThrow({
      where: { id: researcher.run.messageId }, include: { basisScopes: true, disclosureSources: true },
    })
    assert.equal(brief.basisScopes[0]?.scopeId, f.team.channelId)
    assert.equal(brief.disclosureSources[0]?.sourceAuthorUserId, f.team.ownerId)
    researcher.consumedSources!.addAll(brief.basisScopes)
    researcher.consumedSources!.addPrivateConversationSource(brief.disclosureSources[0]!)
    await f.complete(researcher, 'Evidence from the private source.')
    await f.complete(f.context, 'Waiting for evidence and plan.')
    await prisma.runCheckpoint.create({ data: {
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: f.team.organizationId,
      runId: f.team.runId, agentId: f.team.agentId, threadId: f.team.threadId,
      reason: 'wound_down', note: 'The canonical fan-in owns this checkpoint.' } })
    await sweepAgentDelegations(prisma)
    await sweepAgentDelegations(prisma)
    const planning = await f.childContext(plan)
    const planningBrief = await prisma.message.findUniqueOrThrow({ where: { id: planning.run.messageId } })
    assert.match(planningBrief.content, /Evidence from the private source/)
    planning.consumedSources!.addAll(brief.basisScopes)
    await f.complete(planning, 'The integrated plan.')
    await Promise.all([sweepAgentDelegations(prisma), sweepAgentDelegations(prisma)])
    await sweepAgentDelegations(prisma)
    const returns = await prisma.run.findMany({ where: { continuationOfRunId: f.team.runId } })
    assert.equal(returns.length, 1)
    assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: f.team.runId } })).consumedByRunId,
      returns[0]!.id)
    const returned = await prisma.message.findUniqueOrThrow({
      where: { id: returns[0]!.triggerMessageId! }, include: { basisScopes: true, disclosureSources: true },
    })
    assert.match(returned.content, /The integrated plan/)
    assert(returned.basisScopes.some((scope) => scope.scopeId === f.team.channelId))
    assert(returned.disclosureSources.some((source) => source.sourceAuthorUserId === f.team.ownerId))
    assert.equal(await prisma.agentDelegation.count({ where: { rootRunId: f.team.runId, deliveredAt: null } }), 0)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

runDatabaseTest('a private named specialist can branch temporary work and cancellation stops the whole job', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const target = await f.addSpecialist('Discovery')
    const assignment = await f.delegate(target.id)
    await sweepAgentDelegations(prisma)
    const specialist = await f.childContext(assignment)
    await runSpawnSubtaskTool(specialist, { role: 'researcher', task: 'Verify this branch.', capabilityIds: ['channels'] })
    await sweepAgentDelegations(prisma)
    const temporary = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: specialist.run.id } })
    assert.equal(temporary.kind, 'temporary')
    assert.equal(temporary.depth, 2)
    const generic = await f.childContext(temporary)
    assert.equal(generic.runContext!.workerAssignment!.model.model, 'economical-specialist')
    const queued = await prisma.queueJob.findFirstOrThrow({
      where: { idempotencyKey: `specialist-assignment:${temporary.id}` },
    })
    const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
    await assertPrivateAgentExecutionPlacement(prisma, generic.runContext!, payload)
    const otherThread = await prisma.thread.create({ data: { channelId: f.team.channelId } })
    await prisma.run.update({ where: { id: generic.run.id }, data: { threadId: otherThread.id } })
    await assert.rejects(assertPrivateAgentExecutionPlacement(prisma, generic.runContext!, payload), /Private agents/)
    await prisma.run.update({ where: { id: generic.run.id }, data: { threadId: generic.run.threadId } })

    const continued = await prisma.run.create({ data: { agentId: specialist.agentId,
      threadId: specialist.run.threadId, continuationOfRunId: specialist.run.id,
      delegationInvocationId: assignment.id, delegationRootRunId: f.team.runId, delegationDepth: 1,
      status: 'running' } })
    await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { targetRunId: continued.id } })
    assert(await admitGenericWorkerContext(prisma, generic.runContext!),
      'the same generic helper remains admitted when its named coordinator continues')
    await assert.rejects(runSpawnSubtaskTool(generic, { task: 'No generic grandchildren.' }), /Nested generic/)
    assert.equal(await prisma.agentDelegation.count({ where: { parentRunId: generic.run.id } }), 0)
    assert.equal(temporary.requestingUserId, f.team.ownerId)
    const temporaryRun = await prisma.run.findUniqueOrThrow({
      where: { id: temporary.targetRunId! }, include: { thread: { include: { channel: true } } },
    })
    assert.equal(temporaryRun.thread.channel.type, 'dm')
    assert.equal(temporaryRun.thread.channel.visibility, 'private')
    assert.equal(temporaryRun.thread.channel.id, specialist.channel.id)
    assert.notEqual(temporaryRun.threadId, specialist.run.threadId)
    await runWorkerReportTool(generic, { version: 1, state: 'needs_capability',
      summary: 'Need permitted document discovery.', evidence: [], missingCapabilityIds: ['knowledge'] })
    await prisma.run.update({ where: { id: generic.run.id }, data: { status: 'waiting_input' } })
    await prisma.agentDelegation.update({ where: { id: temporary.id }, data: { status: 'awaiting_input' } })
    await prisma.runCheckpoint.create({ data: {
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: f.team.organizationId,
      runId: generic.run.id, agentId: generic.agentId, threadId: generic.run.threadId,
      reason: 'needs_capability', note: 'Same named specialist assignment.' } })
    await assert.rejects(extendGenericWorkerAssignment(generic, {
      assignmentId: temporary.id, capabilityIds: ['knowledge'],
    }), /Nested generic/)
    const coordinator = await f.childContext(assignment)
    await extendGenericWorkerAssignment(coordinator, { assignmentId: temporary.id, capabilityIds: ['knowledge'] })
    const resumed = await f.childContext(temporary)
    assert.notEqual(resumed.run.id, generic.run.id)
    assert.equal(resumed.runContext!.workerAssignment!.model.model, 'economical-specialist')
    assert.equal(resumed.runContext!.workerAssignment!.task, 'Verify this branch.')
    assert.deepEqual(resumed.runContext!.workerAssignment!.capabilityIds, ['channels', 'knowledge'])
    assert.equal(resumed.runContext!.run.delegationDepth, 2)
    await f.complete(f.context, 'Waiting.')
    await prisma.$transaction((tx) => cancelAgentDelegations(tx, {
      organizationId: f.team.organizationId, cancelledByUserId: f.team.ownerId, runId: f.team.runId,
    }))
    assert.equal(await admitDelegationRun(prisma, resumed.run.id), false)
    assert.equal(await prisma.agentDelegation.count({
      where: { rootRunId: f.team.runId, status: { not: 'cancelled' } },
    }), 0)
    await sweepAgentDelegations(prisma)
    assert.equal(await prisma.run.count({ where: { continuationOfRunId: f.team.runId } }), 0)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

runDatabaseTest('an independently bound specialist keeps project scope and can create a project ticket', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const target = await f.addSpecialist('Project manager', f.team.agentId, true)
    await prisma.agentBinding.create({ data: { agentId: target.id, channelId: f.team.channelId } })
    const assignment = await f.delegate(target.id)
    await sweepAgentDelegations(prisma)
    const specialist = await f.childContext(assignment)
    assert.equal(specialist.channel.id, f.team.channelId)
    assert.notEqual(specialist.run.threadId, f.team.threadId)
    await runTicketCreateTool(specialist, { title: 'Delegated project plan', detail: 'Write the implementation plan.' })
    assert.equal(await prisma.task.count({ where: { projectId: f.team.projectId, title: 'Delegated project plan' } }), 1)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

runDatabaseTest('revoked relationships and exhausted aggregate budgets refuse queued descendants', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const target = await f.addSpecialist('Researcher')
    const assignment = await f.delegate(target.id)
    await prisma.agentSpecialist.update({ where: { id: assignment.relationshipId! }, data: { enabled: false } })
    await sweepAgentDelegations(prisma)
    const cancelled = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    assert.equal(cancelled.status, 'cancelled')
    assert.equal(cancelled.targetRunId, null)
    await prisma.agentDelegation.update({
      where: { id: assignment.id }, data: { rootAgentLimits: { maxToolCalls: 1 } },
    })
    await prisma.toolCall.create({ data: {
      runId: f.team.runId, agentId: f.team.agentId, toolName: 'test', inputSummary: 'test', startedAt: new Date(),
    } })
    assert.equal((await delegationBudgetState(prisma, f.team.runId)).reason, null)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

runDatabaseTest('temporary PA presence descendants retain reduced private reach and live placement', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    await prisma.agent.update({ where: { id: f.team.agentId }, data: {
      agentKind: 'personal_assistant', ownerUserId: null, systemManaged: true, visibility: 'team',
      delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
    } })
    await prisma.run.update({ where: { id: f.team.runId }, data: { principalUserId: f.team.ownerId } })
    await prisma.agentBinding.create({ data: {
      agentId: f.team.agentId, channelId: f.team.channelId, principalUserId: f.team.ownerId,
    } })
    await runSpawnSubtaskTool(f.context, { task: 'Work within this shared room.' })
    await sweepAgentDelegations(prisma)
    const first = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: f.team.runId } })
    const child = await f.childContext(first)
    assert.equal(child.runContext!.run.principalUserId, f.team.ownerId)
    assert.equal(child.channel.id, f.team.channelId)
    const childAgent = await prisma.agent.findUniqueOrThrow({ where: { id: child.agentId } })
    child.runContext!.agent.parentAgentId = childAgent.parentAgentId
    const reduced = isPersonalAssistantPresenceRun({
      agentKind: 'shared', principalUserId: child.runContext!.run.principalUserId,
      systemChannelType: child.channel.systemChannelType,
    })
    assert.equal(reduced, true)
    const tools = resolveAgentTools(new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id)),
      BUILTIN_TOOL_DEFINITIONS, null, childAgent.parentAgentId, 'shared', { isPersonalAssistantPresence: reduced })
    assert.equal(tools.allowedIds.has('message_history'), false)
    assert.equal(tools.allowedIds.has('kb_search'), false)
    const genericTools = genericWorkerOperationIds(child.runContext!.workerAssignment ?? null, tools.allowedIds)
    assert.equal(genericTools.has('spawn_subtask'), false)
    await assertPersonalAssistantPresenceRunPlacement(prisma, child.runContext!)
    await assert.rejects(runSpawnSubtaskTool(child, { task: 'No recursive reduced-scope helper.' }), /Nested generic/)
    assert.equal(await prisma.agentDelegation.count({ where: { parentRunId: child.run.id } }), 0)
    await prisma.agentBinding.deleteMany({ where: {
      agentId: f.team.agentId, channelId: f.team.channelId, principalUserId: f.team.ownerId,
    } })
    assert.equal(await admitDelegationRun(prisma, child.run.id), false)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

runDatabaseTest('a cancelled specialist parent cannot wedge its same-principal helper sweep', async t => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  t.after(async () => { await f.cleanup(); await prisma.$disconnect() })
  const assignment = await f.delegate((await f.addSpecialist('Discovery')).id)
  await sweepAgentDelegations(prisma)
  const specialist = await f.childContext(assignment)
  await runSpawnSubtaskTool(specialist, { role: 'researcher', task: 'Verify this branch.' })
  // Reconcile a persisted same-principal record. New nested self-dispatches
  // are blocked by the cycle check before reaching the sweep.
  const saved = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: specialist.run.id } })
  await prisma.agentDelegation.update({ where: { id: saved.id }, data: {
    targetAgentId: specialist.agentId, workerAssignment: {
      ...(saved.workerAssignment as object), executionIdentity: 'same_principal', authorityAgentId: specialist.agentId,
    },
  } })
  await prisma.run.update({ where: { id: specialist.run.id },
    data: { status: 'cancelled', cancelRequestedAt: new Date() } })
  await sweepAgentDelegations(prisma)
  await sweepAgentDelegations(prisma)
  const helper = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: specialist.run.id } })
  assert.equal(helper.targetAgentId, specialist.agentId)
  assert.equal(helper.status, 'cancelled')
  assert(helper.deliveredAt)
})
