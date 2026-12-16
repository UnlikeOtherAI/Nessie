import { createUoaHumanAdmission } from '@nessie/runtime'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { assertRunAdmission, enqueueRunExecution } from '@nessie/db'
import { AuthorizedActionContextSchema, GoalMetadataSchema, RunExecuteJobPayloadSchema,
  TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { seedAdmittedChat } from '../../db/test/chat-launch-fixture.js'
import { createAgentRecord } from '../src/agent-create.js'
import { createConversationGoal, getGoal, updateGoal } from '../src/goal-service.js'
import { loadArchivedGoalRevision, loadGoalAssignment, loadInheritedArchivedGoalRevision,
  loadInheritedGoalAssignment } from '../src/goal-assignment.js'
import { getOutcomeJobRecord } from '../src/outcome-job-presenter.js'
import { activateTicketGoal } from '../src/goal-ticket.js'
import { initialGoalBudget, reserveGoalInference, settleGoalInference } from '../src/goal-budget.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('goal revisions retain original bytes, reject stale evidence and keep safe controls after revocation', async () => {
  // This fixture exercises local installation authority independently of ambient CI UOA discovery.
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `goal-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `goal-${randomUUID()}@example.test`, displayName: 'Goal owner' } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Goal project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Goal team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const context = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id,
    roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  try {
    const agent = await createAgentRecord(prisma, { organizationId: organization.id, ownerUserId: user.id,
      teamId: team.id, name: 'Goal assistant', role: 'assistant', visibility: 'private' })
    assert(agent.homeChannelId)
    const thread = await prisma.thread.create({ data: { channelId: agent.homeChannelId } })
    const message = await prisma.message.create({ data: { threadId: thread.id, userId: user.id,
      role: 'user', content: 'Please make this a goal: explain the eclipses. Keep the original wording.' } })
    const root = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
      triggerMessageId: message.id, status: 'running', goalBudgetState: initialGoalBudget() } })
    const rootTask = await prisma.task.create({ data: { organizationId: organization.id,
      agentId: agent.id, runId: root.id, purpose: 'Explain eclipses', status: 'inbox' } })
    await prisma.$transaction(async tx => {
      const source = { actorContext: context, agentId: agent.id, threadId: thread.id, messageId: message.id }
      await seedAdmittedChat(tx, { ...source, runId: root.id, channelId: agent.homeChannelId! })
      await enqueueRunExecution(tx, RunExecuteJobPayloadSchema.parse({
        ...source, runId: root.id, taskId: rootTask.id, interactive: true,
      }), `goal-fixture:${root.id}`)
    })
    const spec = { schemaVersion: 1 as const, objective: 'Explain eclipses',
      criteria: [{ id: 'answer', requirement: 'Explain lunar and solar eclipses', required: true }] }
    const goal = await createConversationGoal(prisma, context, { spec, sourceRunId: root.id })
    const answer = await prisma.message.create({ data: { threadId: thread.id, agentId: agent.id,
      role: 'assistant', content: 'A solar eclipse covers the Sun. A lunar eclipse shadows the Moon.',
      metadata: { goalOwnerKind: goal.owner.kind, goalOwnerId: goal.owner.id, goalRevision: 1, runId: root.id } } })
    const amendmentMessage = await prisma.message.create({ data: { threadId: thread.id, userId: user.id,
      role: 'user', content: 'Amend the goal: also explain their different frequencies.' } })
    const amendmentRun = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
      triggerMessageId: amendmentMessage.id, status: 'completed' } })
    await updateGoal(prisma, context, goal.owner, { revision: 1, action: 'amend', sourceRunId: amendmentRun.id,
      spec: { ...spec, objective: 'Explain eclipse frequencies', criteria: [...spec.criteria,
        { id: 'frequency', requirement: 'Explain different frequencies', required: true }] } })
    const assignment = await loadGoalAssignment(prisma, context, goal.owner, 2)
    assert.equal(assignment.admittedBlocks.length, 2)
    assert(assignment.bytes.includes(message.content))
    assert(assignment.bytes.includes(amendmentMessage.content))
    const frozenOwner = await prisma.outcomeJob.findUniqueOrThrow({ where: { id: goal.owner.id } })
    const forged = GoalMetadataSchema.parse(frozenOwner.goalMetadata)
    forged.revisions[1]!.spec.objective = 'Unadmitted criterion change'
    await prisma.outcomeJob.update({
      where: { id: goal.owner.id }, data: { goalMetadata: forged as Prisma.InputJsonObject },
    })
    await assert.rejects(loadGoalAssignment(prisma, context, goal.owner, 2), { code: 'GOAL_ASSIGNMENT_CORRUPT' })
    await prisma.outcomeJob.update({ where: { id: goal.owner.id }, data: {
      goalMetadata: GoalMetadataSchema.parse(frozenOwner.goalMetadata) as Prisma.InputJsonObject } })
    const childThread = await prisma.thread.create({ data: { channelId: agent.homeChannelId } })
    const delegationId = randomUUID()
    const childMessage = await prisma.message.create({ data: { threadId: childThread.id,
      role: 'system', clientMessageId: `delegation-brief:${delegationId}`, content: 'Use the admitted eclipse assignment.' } })
    const child = await prisma.run.create({ data: { agentId: agent.id, threadId: childThread.id,
      goalBudgetRootRunId: root.id, status: 'running', triggerMessageId: childMessage.id,
      principalUserId: user.id, outcomeModelProvider: 'openai', outcomeModel: 'fixture-model' } })
    const helper = await prisma.agentDelegation.create({ data: { id: delegationId,
      organizationId: organization.id, rootRunId: root.id,
      parentRunId: root.id, coordinatorAgentId: agent.id, targetAgentId: agent.id, targetRunId: child.id,
      kind: 'specialist', status: 'working', depth: 1, correlationKey: randomUUID(), brief: 'Explain eclipses',
      actorContext: context, returnThreadId: thread.id } })
    assert.equal((await loadInheritedGoalAssignment(prisma, context, child.id, 2)).admittedBlocks.length, 2)
    const otherTeam = AuthorizedActionContextSchema.parse({ ...context,
      tenant: { ...context.tenant, teamId: randomUUID() } })
    await assert.rejects(loadInheritedGoalAssignment(prisma, otherTeam, child.id, 2), { code: 'GOAL_NOT_FOUND' })
    await prisma.run.update({ where: { id: child.id }, data: { delegationRootRunId: root.id,
      delegationInvocationId: helper.id, delegationDepth: 1 } })
    // The helper has already run before it parks, using its admitted delegation parent.
    await assertRunAdmission(prisma, { runId: child.id, agentId: agent.id,
      threadId: childThread.id, actorContext: context })
    await updateGoal(prisma, context, goal.owner, { revision: 2, action: 'pause' })
    await assert.rejects(updateGoal(prisma, context, goal.owner, { revision: 2, action: 'complete' },
      'model', root.id), { code: 'GOAL_USER_PAUSED' })
    await prisma.run.update({ where: { id: child.id }, data: { status: 'completed', finishedAt: new Date() } })
    await prisma.runCheckpoint.create({ data: {
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: organization.id, runId: child.id,
      agentId: agent.id, threadId: childThread.id, rootMessageId: childMessage.id,
      reason: 'paused', note: 'Continue the same admitted eclipse assignment.' } })
    await updateGoal(prisma, context, goal.owner, { revision: 2, action: 'resume' })
    const resumedHelper = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: helper.id } })
    assert(resumedHelper.targetRunId && resumedHelper.targetRunId !== child.id)
    const resumedChild = await prisma.run.findUniqueOrThrow({ where: { id: resumedHelper.targetRunId } })
    assert.equal(resumedChild.goalOwnerId, null)
    assert.equal(resumedChild.goalBudgetRootRunId, root.id)
    assert.equal(resumedChild.principalUserId, user.id)
    assert.equal(resumedChild.outcomeModel, child.outcomeModel)
    assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: child.id } })).consumedByRunId,
      resumedChild.id)
    const nextMessage = await prisma.message.create({ data: { threadId: thread.id, userId: user.id,
      role: 'user', content: 'Amend the goal again: cover eclipse safety.' } })
    const nextRun = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
      triggerMessageId: nextMessage.id, status: 'completed' } })
    await updateGoal(prisma, context, goal.owner, { revision: 2, action: 'amend', sourceRunId: nextRun.id,
      spec: { ...spec, objective: 'Explain eclipse safety', criteria: [...spec.criteria,
        { id: 'frequency', requirement: 'Explain different frequencies', required: true },
        { id: 'safety', requirement: 'Explain safe viewing', required: true }] } })
    const activeAssignment = await loadGoalAssignment(prisma, context, goal.owner, 3)
    assert.deepEqual(activeAssignment.admittedBlocks.map(block => block.revision), [1, 3])
    assert.deepEqual(activeAssignment.archivedBlocks.map(block => block.revision), [2])
    assert(activeAssignment.bytes.includes(message.content))
    assert(activeAssignment.bytes.includes(nextMessage.content))
    assert(!activeAssignment.bytes.includes(amendmentMessage.content))
    assert(activeAssignment.archivedBlocks[0]!.bytes.includes(amendmentMessage.content))
    assert.deepEqual(activeAssignment.criteria.map(criterion => criterion.id), ['answer', 'frequency', 'safety'])
    assert.equal((await loadArchivedGoalRevision(prisma, context, goal.owner, 2,
      activeAssignment.archivedBlocks[0]!.sha256)).bytes, activeAssignment.archivedBlocks[0]!.bytes)
    await assert.rejects(loadInheritedGoalAssignment(prisma, context, resumedChild.id, 3),
      { code: 'GOAL_NOT_FOUND' })
    assert.equal((await loadInheritedArchivedGoalRevision(prisma, context, resumedChild.id, 2,
      activeAssignment.archivedBlocks[0]!.sha256)).bytes, activeAssignment.archivedBlocks[0]!.bytes)
    // Amendment cancels active work, while historical reads still require exact lineage and current source access.
    const archiveChild = await prisma.run.create({ data: { agentId: agent.id, threadId: childThread.id,
      goalBudgetRootRunId: root.id, status: 'running', triggerMessageId: childMessage.id,
      principalUserId: user.id } })
    await prisma.agentDelegation.create({ data: { organizationId: organization.id, rootRunId: root.id,
      parentRunId: root.id, coordinatorAgentId: agent.id, targetAgentId: agent.id, targetRunId: archiveChild.id,
      kind: 'specialist', status: 'working', depth: 1, correlationKey: randomUUID(), brief: 'Explain safe eclipses',
      actorContext: context, returnThreadId: thread.id } })
    assert.equal((await loadInheritedArchivedGoalRevision(prisma, context, archiveChild.id, 2,
      activeAssignment.archivedBlocks[0]!.sha256)).bytes, activeAssignment.archivedBlocks[0]!.bytes)
    await assert.rejects(loadInheritedArchivedGoalRevision(prisma, otherTeam, archiveChild.id, 2,
    activeAssignment.archivedBlocks[0]!.sha256), { code: 'GOAL_NOT_FOUND' })
    await prisma.message.update({ where: { id: amendmentMessage.id }, data: { deletedAt: new Date() } })
    await assert.rejects(loadArchivedGoalRevision(prisma, context, goal.owner, 2,
      activeAssignment.archivedBlocks[0]!.sha256), { code: 'GOAL_SOURCE_REVOKED' })
    await assert.rejects(loadInheritedArchivedGoalRevision(prisma, context, resumedChild.id, 2,
      activeAssignment.archivedBlocks[0]!.sha256), { code: 'GOAL_SOURCE_REVOKED' })
    assert.deepEqual((await loadGoalAssignment(prisma, context, goal.owner, 3)).admittedBlocks
      .map(block => block.revision), [1, 3], 'a revoked obsolete source cannot re-enter the active prompt')
    assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: helper.id } })).status,
      'cancelled')
    assert((await prisma.run.findUniqueOrThrow({ where: { id: resumedChild.id } })).cancelRequestedAt)
    await assert.rejects(updateGoal(prisma, context, goal.owner, { revision: 3, action: 'complete',
      evidence: [{ criterionId: 'answer', result: 'satisfied', evidence: { kind: 'answer', messageId: answer.id } }] },
    'model', root.id), { code: 'GOAL_EVIDENCE_INVALID' })
    await assert.rejects(updateGoal(prisma, context, goal.owner, { revision: 1, action: 'pause' }),
      { code: 'GOAL_REVISION_CHANGED' })
    const unknownBudget = initialGoalBudget()
    unknownBudget.reservations.push({ invocationId: 'unknown-goal-provider', state: 'unknown',
      tokens: 10, calls: 1, toolCalls: 0, activeMs: 100 })
    await prisma.run.update({ where: { id: root.id }, data: { goalBudgetState: unknownBudget } })
    const paused = await updateGoal(prisma, context, goal.owner, { revision: 3, action: 'pause' })
    assert.equal(paused.canResume, true, 'unknown usage never holds a paused goal')
    assert.notEqual((await updateGoal(prisma, context, goal.owner, { revision: 3, action: 'resume' })).state,
      'paused', 'Resume goes ahead; the unknown stays as liability')
    const kept = (await prisma.run.findUniqueOrThrow({ where: { id: root.id } }))
      .goalBudgetState as unknown as typeof unknownBudget
    assert.deepEqual(kept.reservations.map(row => [row.state, row.tokens]), [['unknown', 10]])
    await prisma.message.update({ where: { id: message.id }, data: { deletedAt: new Date() } })
    await assert.rejects(loadGoalAssignment(prisma, context, goal.owner, 3), { code: 'GOAL_SOURCE_REVOKED' })
    const safe = await getGoal(prisma, context, goal.owner)
    assert.equal(safe.objective, 'Goal assignment unavailable')
    assert.equal(safe.canStop, true)
    const presented = await getOutcomeJobRecord(prisma, context, goal.owner.id)
    assert.equal(presented.goal?.criteria.length, 0)
    assert.equal(presented.outcome, safe.objective)
    assert.equal((await updateGoal(prisma, context, goal.owner, { revision: 3, action: 'pause' })).state, 'paused')
    assert.equal((await updateGoal(prisma, context, goal.owner, { revision: 3, action: 'stop' })).state, 'cancelled')
    const ticketThread = await prisma.thread.create({ data: { channelId: agent.homeChannelId } })
    const ticketSource = await prisma.message.create({ data: { threadId: ticketThread.id,
      role: 'system', content: 'Run this assigned ticket as a goal.' } })
    const ticketBoard = await prisma.board.create({ data: { organizationId: organization.id,
      projectId: project.id, name: 'Goal tickets', position: 0 } })
    const ticketOrigin = { organizationId: organization.id, teamId: team.id, userId: user.id }
    const ticketAuthority = createUoaHumanAdmission(prisma, { settings: null, uoaConfigured: false })
    const ticketTrigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'ticket_changed',
      targetChannelId: agent.homeChannelId, scopeProjectId: project.id, scopeBoardId: ticketBoard.id,
      enabled: true, status: 'active', config: { boardId: ticketBoard.id, onAssignment: true, launchOrigin: ticketOrigin } } })
    const ticketTask = await prisma.task.create({ data: { organizationId: organization.id, projectId: project.id,
      boardId: ticketBoard.id, assigneeAgentId: agent.id, title: 'Eclipse ticket', detail: 'Explain eclipses',
      purpose: 'Explain eclipses', status: 'inbox' } })
    const work = await prisma.agentTicketWork.create({ data: { organizationId: organization.id,
      agentId: agent.id, taskId: ticketTask.id, projectId: project.id, triggerId: ticketTrigger.id,
      threadId: ticketThread.id, status: 'active', ownerOrigin: ticketOrigin } })
    const ticketDelivery = await prisma.agentTriggerDelivery.create({ data: {
      triggerId: ticketTrigger.id, launchRevision: ticketTrigger.launchRevision, source: 'task_event',
      status: 'delivered', deliveredAt: new Date(),
    } })
    const ticketRoot = await prisma.run.create({ data: { agentId: agent.id, threadId: ticketThread.id,
      ticketWorkId: work.id, triggerId: ticketTrigger.id, triggerDeliveryId: ticketDelivery.id,
      triggerMessageId: ticketSource.id,
      status: 'running', goalBudgetState: initialGoalBudget() } })
    const ticketActor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: agent.id },
      tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
        purpose: TICKET_WORK_PURPOSE, ticketWorkId: work.id, authorizerOrigin: ticketOrigin,
        threadId: ticketThread.id, correlationId: ticketRoot.id } })
    await prisma.$transaction(tx => enqueueRunExecution(tx, RunExecuteJobPayloadSchema.parse({
      actorContext: ticketActor, agentId: agent.id, runId: ticketRoot.id, taskId: ticketTask.id,
      threadId: ticketThread.id, messageId: ticketSource.id, interactive: false,
    }), `goal-fixture:${ticketRoot.id}`))
    await activateTicketGoal(prisma, context, work.id)
    const ticketChild = await prisma.run.create({ data: { agentId: agent.id, threadId: childThread.id,
      goalBudgetRootRunId: ticketRoot.id, status: 'running' } })
    await prisma.agentDelegation.create({ data: { organizationId: organization.id, rootRunId: ticketRoot.id,
      parentRunId: ticketRoot.id, coordinatorAgentId: agent.id, targetAgentId: agent.id,
      targetRunId: ticketChild.id, kind: 'specialist', status: 'working', depth: 1,
      correlationKey: randomUUID(), brief: 'Explain eclipses', actorContext: ticketActor,
      returnThreadId: ticketThread.id } })
    const childActor = AuthorizedActionContextSchema.parse({ ...ticketActor, actionContext: {
      ...ticketActor.actionContext, threadId: childThread.id, correlationId: ticketChild.id } })
    assert.equal((await loadInheritedGoalAssignment(prisma, childActor, ticketChild.id, 1, ticketAuthority)).owner.id,
      work.id)
    await assert.rejects(loadInheritedGoalAssignment(prisma, { ...childActor, actionContext: {
      ...childActor.actionContext, authorizerOrigin: undefined } }, ticketChild.id, 1, ticketAuthority),
    { code: 'GOAL_ADMISSION_UNAVAILABLE' })
    await assert.rejects(loadGoalAssignment(prisma, childActor, { kind: 'ticket_work', id: work.id }, 1),
      { code: 'GOAL_NOT_FOUND' }) // Read-only inherited lookup never grants direct owner control authority.
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: organization.id, userId: user.id } }, data: { deactivatedAt: new Date() } })
    await assert.rejects(loadInheritedGoalAssignment(prisma, childActor, ticketChild.id, 1, ticketAuthority),
      { code: 'GOAL_ADMISSION_UNAVAILABLE' })
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: organization.id, userId: user.id } }, data: { deactivatedAt: null } })
    assert.equal((await updateGoal(prisma, context, { kind: 'ticket_work', id: work.id },
      { revision: 1, action: 'stop' })).state, 'cancelled')
    const stopped = await prisma.task.findUniqueOrThrow({ where: { id: ticketTask.id } })
    assert.equal(stopped.startGeneration, ticketTask.startGeneration + 1)
  } finally {
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id } } })
    await prisma.outcomeJob.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  }
})

databaseTest('database owner locks serialize overlapping root reservations and cross-owner thread claims', async () => {
  // This fixture exercises local installation authority independently of ambient CI UOA discovery.
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `goal-lock-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `goal-lock-${randomUUID()}@example.test`, displayName: 'Goal lock owner' } })
  try {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Goal locks' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Goal locks' } })
    const channel = await prisma.channel.create({ data: { organizationId: organization.id,
      projectId: project.id, teamId: team.id, label: 'Goal locks', slug: 'goal-locks' } })
    const agent = await prisma.agent.create({ data: { organizationId: organization.id, name: 'Locks',
      role: 'assistant' } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const root = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    const metadata = GoalMetadataSchema.parse({ revisions: [{ revision: 1, spec: { schemaVersion: 1,
      objective: 'Answer',
      criteria: [{ id: 'answer', requirement: 'Answer', required: true }] }, bytes: 'Answer', sha256: 'a'.repeat(64),
      sourceLineage: { sourceRunId: root.id, sourceMessageId: randomUUID(), basis: [], privateSources: [] },
      authorizedByUserId: user.id, admittedAt: new Date().toISOString() }], budgetRootRunId: root.id,
      cursor: 0, suspension: null, pausedAt: null, noProgressTurns: 0, evidence: [], settledRunIds: [] })
    const owner = await prisma.outcomeJob.create({ data: { organizationId: organization.id, requesterUserId: user.id,
      leadAgentId: agent.id, originThreadId: thread.id, title: 'Answer', outcome: 'Answer', status: 'working',
      goalRevision: 1, goalMetadata: metadata as Prisma.InputJsonObject } })
    await prisma.run.update({ where: { id: root.id }, data: { goalOwnerKind: 'outcome_job', goalOwnerId: owner.id,
      goalRevision: 1, goalBudgetRootRunId: root.id,
      goalBudgetState: initialGoalBudget({ maxTokens: 100, maxCalls: 4, maxToolCalls: 2,
        maxActiveMs: 10000, maxWallMs: 100000 }) } })
    const invocationIds = [randomUUID(), randomUUID()]
    const results = await Promise.allSettled(invocationIds.map((invocationId) => reserveGoalInference(prisma, {
      rootRunId: root.id, invocationId, inputTokens: 10, maxOutputTokens: 50, activeMs: 1000 })))
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2)
    await reserveGoalInference(prisma, { rootRunId: root.id, invocationId: randomUUID(),
      inputTokens: 1, maxOutputTokens: 1, activeMs: 1 })
    for (const result of results) if (result.status === 'fulfilled') await settleGoalInference(prisma, {
      rootRunId: root.id, invocationId: result.value.reservationId, status: 'confirmed', inputTokens: 10,
      outputTokens: result.value.maxOutputTokens, activeMs: 100 })
    await reserveGoalInference(prisma, { rootRunId: root.id, invocationId: randomUUID(),
      inputTokens: 1, maxOutputTokens: 1, activeMs: 1 })
    const task = await prisma.task.create({ data: { organizationId: organization.id, projectId: project.id,
      purpose: 'Answer', status: 'inbox' } })
    await assert.rejects(prisma.agentTicketWork.create({ data: { organizationId: organization.id,
      agentId: agent.id, taskId: task.id, projectId: project.id, threadId: thread.id,
      status: 'active', goalRevision: 1, goalMetadata: metadata as Prisma.InputJsonObject } }), { code: 'P2002' })
  } finally {
    await prisma.outcomeJob.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  }
})
