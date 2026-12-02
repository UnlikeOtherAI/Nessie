import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assignProjectTask, resolveTicketChangedTrigger, updateProjectTask, resumeSuspendedRun,
  cancelTicketWorkReminder, moveProjectTaskToColumn } from '@nessie/team-admin'
import { resolveDisclosureViewer, viewerSatisfiesBasis, resolvePrivateTicketWorkAuthority,
  canUserReadRunDerivedRecord } from '@nessie/runtime'
import { runTicketBoardReadTool, runTicketListTool, runTicketReadTool, runTicketMoveTool } from '../../src/run/pa-tools/tickets.js'
import { runTicketLabelsReadTool } from '../../src/run/pa-tools/ticket-labels.js'
import { runTicketSearchTool } from '../../src/run/pa-tools/ticket-search.js'
import { resolveKnowledgeAccessViewers } from '../../src/run/pa-tools/knowledge-page-gate.js'
import { ticketEpicLines } from '../../src/run/pa-tools/ticket-hierarchy-lines.js'
import { resolveTicketMember } from '../../src/run/pa-tools/ticket-member.js'
import { runTicketCommentAddTool } from '../../src/run/pa-tools/ticket-comments.js'
import { drainPendingThreadMessages } from '@nessie/db'
import { startAutoContinuation } from '../../src/run/execute/continuation.js'
import { persistRunCheckpoint } from '../../src/run/execute/checkpoint.js'
import { assertPrivateAgentExecutionPlacement } from '../../src/run/execute/private-agent-placement.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, newTask, seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

runDatabaseTest('explicit private assignment runs in owner home with exact board authority and private publication denied', async t => {
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  })
  await prisma.agentBinding.deleteMany({ where: { agentId: s.agentId } })
  await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'private', ownerUserId: s.editorId } })
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const home = await prisma.project.create({ data: { organizationId: s.organizationId, teamId: s.teamId, name: 'Home' } })
  await prisma.team.update({ where: { id: s.teamId }, data: { projectId: home.id } })
  const channel = await prisma.channel.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    projectId: home.id, type: 'dm', visibility: 'private', label: 'Private CTO home', slug: randomUUID(),
    dmKey: privateAgentHomeKey({ organizationId: s.organizationId, agentId: s.agentId, ownerUserId: s.editorId }) } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: s.editorId } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: s.agentId } })
  const input = { agent: { id: s.agentId, name: s.agentName, organizationId: s.organizationId },
    config: { boardId: s.boardId, onAssignment: true, endOn: [{ category: 'done' }],
      instructions: { general: 'Keep the internal process private.' } },
    enabled: true, excludeTriggerId: s.triggerId, targetChannelId: channel.id }
  const resolved = await prisma.$transaction(tx => resolveTicketChangedTrigger(tx, input))
  assert.equal(resolved.scopeProjectId, s.projectId)
  assert.notEqual(resolved.scopeProjectId, home.id)
  await assert.rejects(prisma.$transaction(tx => resolveTicketChangedTrigger(tx, {
    ...input, targetChannelId: s.channelId,
  })))
  await assert.rejects(prisma.$transaction(tx => resolveTicketChangedTrigger(tx, {
    ...input, config: { ...input.config, pickup: { columnIds: [s.columns.inProgress] } },
  })))
  const original = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  const authorizerOrigin = (original.config as Record<string, unknown>)['authorizerOrigin']
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { ...resolved,
    config: { ...(resolved.config as Record<string, unknown>), authorizerOrigin } } })
  const task = await newTask(prisma, s, { detail: 'Project-owned ticket details.' })
  const unrelated = await newTask(prisma, s, { title: 'Unrelated ticket' })
  const assignment = await assignProjectTask(prisma, { taskId: task.id, organizationId: s.organizationId,
    actorContext: s.actorContext, assigneeAgentId: s.agentId, origin: { kind: 'session' } })
  assert.ok(!('error' in assignment))
  const seen = new Set<string>()
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id, triggerId: s.triggerId } })
  const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: work.threadId } })
  assert.equal(thread.channelId, channel.id)
  assert.equal(thread.title, 'Private ticket work')
  assert.equal(run.principalUserId, null)
  // The owner who assigned it hears from the agent in its home, as its own
  // message, under the work project's and the private agent's basis.
  const ack = await prisma.message.findUniqueOrThrow({ where: { id: work.id },
    include: { thread: true, basisScopes: { select: { scopeType: true, scopeId: true } } } })
  assert.equal(ack.thread.channelId, channel.id)
  assert.notEqual(ack.threadId, work.threadId)
  assert.deepEqual([ack.role, ack.agentId], ['assistant', s.agentId])
  assert.deepEqual(ack.metadata, { ticketWorkStarted: { schemaVersion: 1, workId: work.id, taskId: task.id } })
  assert.deepEqual(ack.basisScopes.map(row => `${row.scopeType}:${row.scopeId}`).sort(),
    [`agent:${s.agentId}`, `project:${s.projectId}`])
  assert.equal(await prisma.channel.count({ where: { organizationId: s.organizationId, type: 'dm' } }), 1,
    'no shared DM is opened for a private agent')
  const kickoffJob = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
  })
  const kickoffPayload = RunExecuteJobPayloadSchema.parse(kickoffJob.payload)
  const executionContext = { run,
    agent: await prisma.agent.findUniqueOrThrow({ where: { id: s.agentId } }),
    channel: await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } }),
  } as unknown as RunContext
  await assertPrivateAgentExecutionPlacement(prisma, executionContext, kickoffPayload)
  const actor = kickoffPayload.actorContext
  for (const altered of [
    { ...actor, actionContext: { ...actor.actionContext, purpose: 'conversation' } },
    { ...actor, actionContext: { ...actor.actionContext, ticketWorkId: randomUUID() } },
    { ...actor, actor: { ...actor.actor, actorId: s.editorId, actorType: 'user' } },
    { ...actor, actionContext: { ...actor.actionContext, effectiveUserId: s.editorId } },
  ]) {
    await assert.rejects(assertPrivateAgentExecutionPlacement(prisma, executionContext,
      { ...kickoffPayload, actorContext: altered } as typeof kickoffPayload), /Private agents/)
  }

  const basis = await prisma.messageBasisScope.findMany({ where: { messageId: run.triggerMessageId! } })
  assert.ok(basis.some(row => row.scopeType === 'project' && row.scopeId === s.projectId))
  assert.ok(basis.some(row => row.scopeType === 'agent' && row.scopeId === s.agentId))
  const reminder = await prisma.agentReminder.create({ data: { agentId: s.agentId, workId: work.id,
    threadId: work.threadId, note: 'Private follow-up', dueAt: new Date(Date.now() + 60_000) } })
  assert.equal(await cancelTicketWorkReminder(prisma, { taskId: task.id,
    reminderId: reminder.id, byUserId: s.outsiderId }), null)
  assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, 'pending')
  assert.ok(await cancelTicketWorkReminder(prisma, { taskId: task.id,
    reminderId: reminder.id, byUserId: s.editorId }))
  const context = ticketWorkToolContext(prisma, s, work)
  context.channel.id = channel.id
  context.channel.projectId = home.id
  context.run.id = run.id
  context.actorContext.tenant.projectId = s.projectId
  const knowledge = await resolveKnowledgeAccessViewers(context)
  assert.deepEqual([...knowledge.viewer.projectIds], [s.projectId])
  assert.deepEqual([...knowledge.viewer.visibleAgentIds], [s.agentId])
  assert.equal(knowledge.disclosureViewer.kind, 'agent')
  assert.match((await runTicketListTool(context, {})).outputPreview, /Tickets \(1\)/)
  assert.match((await runTicketReadTool(context, { ticketId: task.id })).outputPreview, /Project-owned ticket details/)
  await assert.rejects(runTicketReadTool(context, { ticketId: unrelated.id }))
  const epicType = await prisma.taskType.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, boardId: s.boardId, name: 'Epic', normalizedName: 'epic', icon: 'layers', role: 'epic', position: 0 } })
  await prisma.task.update({ where: { id: task.id }, data: { typeId: epicType.id } })
  await prisma.task.update({ where: { id: unrelated.id }, data: { parentTaskId: task.id } })
  const epicRead = await runTicketReadTool(context, { ticketId: task.id })
  assert.ok(!epicRead.outputPreview.includes(unrelated.title!))
  assert.ok(!epicRead.outputPreview.includes(unrelated.id))
  await assert.rejects(runTicketSearchTool(context, { text: 'Unrelated' }))
  assert.deepEqual(await ticketEpicLines(context, await resolveTicketMember(context), task), [])
  const otherBoard = await prisma.board.create({ data: { projectId: s.projectId, organizationId: s.organizationId,
    name: 'Unrelated board', position: 1 } })
  const boardRead = await runTicketBoardReadTool(context, {})
  assert.ok(!boardRead.outputPreview.includes(otherBoard.id))
  const siblingColumn = await prisma.boardColumn.create({ data: { boardId: otherBoard.id,
    organizationId: s.organizationId, name: 'Sibling progress', category: 'in_progress', position: 0 } })
  await assert.rejects(runTicketMoveTool(context, { ticketId: task.id, columnId: siblingColumn.id }))
  let providerCalls = 0
  const siblingMove = await moveProjectTaskToColumn(prisma, { taskId: task.id,
    organizationId: s.organizationId, columnId: siblingColumn.id, actorId: null, agentId: s.agentId,
    unattended: true, origin: { kind: 'agent', runId: run.id, agentId: s.agentId } },
  { apply: async () => { providerCalls++; return null } })
  assert.deepEqual(siblingMove, { error: 'COLUMN_NOT_FOUND' })
  assert.equal(providerCalls, 0)
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).boardId, null)
  assert.match((await runTicketMoveTool(context, { ticketId: task.id, columnId: s.columns.inProgress })).outputPreview,
    /Moved ticket/)
  await prisma.projectMember.create({ data: { projectId: s.projectId, userId: s.outsiderId } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.outsiderId } })
  const ownLabel = await prisma.taskLabel.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, boardId: s.boardId, name: 'Assigned-board label', normalizedName: 'assigned-board label' } })
  const siblingLabel = await prisma.taskLabel.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, boardId: otherBoard.id, name: 'Sibling-only label', normalizedName: 'sibling-only label' } })
  await prisma.taskLabelLink.create({ data: { taskId: unrelated.id, labelId: ownLabel.id } })
  const labels = await runTicketLabelsReadTool(context, {})
  assert.ok(labels.outputPreview.includes(ownLabel.name))
  assert.ok(!labels.outputPreview.includes(siblingLabel.name))
  assert.ok(!labels.outputPreview.includes(otherBoard.id))
  assert.ok(!labels.outputPreview.includes('tickets='))
  await assert.rejects(runTicketLabelsReadTool(context, { boardId: otherBoard.id }))
  const privateResearch = await prisma.agent.create({ data: {
    organizationId: s.organizationId, teamId: s.teamId, ownerUserId: s.editorId,
    name: 'Private research', visibility: 'private',
  } })
  context.consumedSources?.add({ scopeType: 'agent', scopeId: privateResearch.id })
  await assert.rejects(runTicketCommentAddTool(context, { ticketId: task.id, body: 'Private process text' }))
  assert.equal(await prisma.taskComment.count({ where: { taskId: task.id } }), 0)
  const authorityInput = { organizationId: s.organizationId, agentId: s.agentId, runId: run.id,
    threadId: work.threadId, ticketWorkId: work.id, taskId: task.id, mode: 'mutate' as const }
  assert.ok(await resolvePrivateTicketWorkAuthority(prisma, authorityInput))
  // An update while the first run holds the slot queues a real kickoff.
  const update = await updateProjectTask(prisma, { organizationId: s.organizationId, taskId: task.id,
    fields: { detail: 'Updated ticket detail' }, actorId: s.editorId, origin: { kind: 'session' } })
  assert.ok(!('error' in update))
  await drainTicketJobs(prisma, s, seen)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: work.threadId } }), 1)
  await prisma.run.update({ where: { id: run.id }, data: { status: 'completed', finishedAt: new Date() } })
  const drainedId = await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId: work.threadId })
  assert.ok(drainedId)
  const drained = await prisma.run.findUniqueOrThrow({ where: { id: drainedId } })
  assert.equal(drained.ticketWorkId, work.id)
  assert.equal(drained.triggerId, s.triggerId)
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: drained.id } },
  })
  const source = RunExecuteJobPayloadSchema.parse(job.payload)
  const checkpoint = (runId: string, taskId: string) => persistRunCheckpoint(prisma, {
    investigation: {},
    agentId: s.agentId, organizationId: s.organizationId, runId, taskId, threadId: work.threadId,
    basis: [{ scopeType: 'project', scopeId: s.projectId }, { scopeType: 'agent', scopeId: privateResearch.id }],
    disclosureSources: [], generation: 1, note: 'Private working notes', reason: 'token_limit',
    rootMessageId: null, sources: [],
  })
  await checkpoint(drained.id, source.taskId)
  await prisma.run.update({ where: { id: drained.id }, data: { status: 'waiting_approval' } })
  const resumed = await prisma.$transaction(tx => resumeSuspendedRun(tx, {
    organizationId: s.organizationId, runId: drained.id, suspendedStatus: 'waiting_approval',
    triggerMessageId: drained.triggerMessageId!, resumeActorContext: source.actorContext,
    resumedByUserId: s.editorId, interactive: false, queueKeyPrefix: 'private-test:approval',
  }))
  const approved = await prisma.run.findUniqueOrThrow({ where: { id: resumed.runId } })
  assert.equal(approved.ticketWorkId, work.id)
  assert.equal(approved.triggerId, s.triggerId)
  assert.equal(approved.principalUserId, null)
  const approvedJob = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: approved.id } },
  })
  const approvedSource = RunExecuteJobPayloadSchema.parse(approvedJob.payload)
  const checkpointId = await checkpoint(approved.id, resumed.taskId)
  await prisma.run.update({ where: { id: approved.id }, data: { status: 'completed', finishedAt: new Date() } })
  const continuation = { attempt: 1, checkpointId, source: approvedSource, stoppedRun: {
    agentId: s.agentId, channelId: channel.id, id: approved.id, organizationId: s.organizationId,
    principalUserId: null, replyPlacement: approved.replyPlacement, threadId: work.threadId,
  } }
  const autoId = await startAutoContinuation(prisma, continuation)
  assert.ok(autoId)
  const auto = await prisma.run.findUniqueOrThrow({ where: { id: autoId } })
  assert.equal(auto.ticketWorkId, work.id)
  assert.equal(auto.triggerId, s.triggerId)
  await prisma.run.update({ where: { id: auto.id }, data: { status: 'completed', finishedAt: new Date() } })
  const autoJob = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: auto.id } },
  })
  const revokedSource = RunExecuteJobPayloadSchema.parse(autoJob.payload)
  const revokedCheckpointId = await checkpoint(auto.id, revokedSource.taskId)
  await prisma.projectMember.deleteMany({ where: { projectId: s.projectId, userId: s.editorId } })
  assert.equal(await resolvePrivateTicketWorkAuthority(prisma, authorityInput), null)
  assert.equal(await startAutoContinuation(prisma, { ...continuation, checkpointId: revokedCheckpointId,
    source: revokedSource, stoppedRun: { ...continuation.stoppedRun, id: auto.id } }), null)
  const unclaimed = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: revokedCheckpointId } })
  assert.equal(unclaimed.consumedByRunId, null)
  await prisma.run.update({ where: { id: auto.id }, data: { status: 'waiting_approval' } })
  await assert.rejects(prisma.$transaction(tx => resumeSuspendedRun(tx, {
    organizationId: s.organizationId, runId: auto.id, suspendedStatus: 'waiting_approval',
    triggerMessageId: auto.triggerMessageId!, resumeActorContext: revokedSource.actorContext,
    resumedByUserId: s.editorId, interactive: false, queueKeyPrefix: 'private-test:revoked',
  })))
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: auto.id } })).status, 'waiting_approval')
  await assert.rejects(runTicketReadTool(context, { ticketId: task.id }))
  const viewer = await resolveDisclosureViewer(prisma, s.organizationId, s.editorId, { teamId: s.teamId })
  const kickoffBasis = basis.map(row => ({ scopeId: row.scopeId, scopeType: row.scopeType }))
  assert.equal(viewerSatisfiesBasis(kickoffBasis, viewer), false)
  const derivedReadable = () => canUserReadRunDerivedRecord(prisma, { organizationId: s.organizationId,
    runId: auto.id, userId: s.editorId, uoaIdentity: undefined })
  // A public project's content stays readable to its team without joining,
  // so only a protected project makes the removed membership the read boundary.
  assert.equal(await derivedReadable(), true, 'public project content does not require membership')
  await prisma.project.update({ where: { id: s.projectId }, data: { visibility: 'protected' } })
  assert.equal(await derivedReadable(), false, 'a removed member cannot read protected project content')

})
