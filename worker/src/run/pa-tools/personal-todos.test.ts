import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, sharedAgentDmKey } from '@nessie/schemas'
import { agentTodoKickoffMetadata, createAgentTodoTemplate, listAgentTodos,
  publishAgentTodoUpdated } from '@nessie/team-admin'
import { runTodoStartTool, runTodoStepUpdateTool, runTodoTemplateProposeTool } from './todos.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveAgentTodoKickoffPrompt } from '../execute/todo-kickoff.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ordinary agent home saves private checklists while explicit legacy team ids stay shared', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const otherId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Ordinary home todos' } })
    await prisma.user.createMany({ data: [userId, otherId].map((id) => ({
      id, email: `${id}@test.invalid`, displayName: 'Fixture',
    })) })
    const project = await prisma.project.create({ data: { organizationId, name: 'Fixture project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Fixture team' } })
    const agent = await prisma.agent.create({ data: {
      organizationId, name: 'Hotel agent', agentKind: 'shared', todosEnabled: true,
      visibility: 'team',
    } })
    const channel = await prisma.channel.create({ data: {
      projectId: project.id, teamId: team.id, organizationId,
      label: 'Hotel private home', slug: `hotel-${randomUUID()}`,
      dmKey: sharedAgentDmKey({ agentId: agent.id, organizationId,
        teamId: team.id, userId }),
      visibility: 'private', type: 'dm',
      members: { create: { userId } },
      agentBindings: { create: { agentId: agent.id } },
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Hotel work' } })
    const run = await prisma.run.create({ data: { agentId: agent.id,
      threadId: thread.id, status: 'running' } })
    const sources = createConsumedSourceSink()
    // Mandatory canonical instructions stamp the agent's document audience.
    sources.add({ scopeType: 'agent', scopeId: agent.id })
    sources.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: userId })
    const context = { agentId: agent.id, agentKind: 'shared',
      channel: { ...channel, memberUserIds: [userId] }, prisma,
      actorContext: { actor: { actorType: 'user', actorId: userId },
        tenant: { organizationId: parseOrganizationId(organizationId), teamId: team.id },
        actionContext: { requestId: randomUUID() } },
      run: { id: run.id, threadId: thread.id, messageId: randomUUID() },
      runContext: { agent, channel: { ...channel, memberUserIds: [userId] },
        boundAgentIds: [agent.id] }, consumedSources: sources,
      realtimeTransport: { publishWs: async () => undefined },
    } as unknown as BuiltinToolRuntimeContext
    const proposed = JSON.parse((await runTodoTemplateProposeTool(context, {
      name: 'Morning handover', steps: [{ title: 'Search', instructions: 'Check arrivals.' }],
    })).outputPreview)
    assert.equal(proposed.visibility, 'private')
    const own = JSON.parse((await runTodoStartTool(context, { templateId: proposed.id })).outputPreview)
    assert.equal(own.visibility, 'private')
    assert.equal((await prisma.agentTodo.findUniqueOrThrow({ where: { id: own.id } })).principalUserId, userId)
    const inventory = await listAgentTodos(prisma, { agentId: agent.id, organizationId,
      principalUserId: null, visiblePrincipalUserId: userId, teamId: team.id })
    assert.deepEqual(inventory.map((item) => item.id), [own.id])
    const otherInventory = await listAgentTodos(prisma, { agentId: agent.id, organizationId,
      principalUserId: null, visiblePrincipalUserId: otherId, teamId: team.id })
    assert.deepEqual(otherInventory, [])
    const shared = await createAgentTodoTemplate(prisma, { agentId: agent.id,
      organizationId, teamId: team.id, principalUserId: null, authorType: 'user',
      createdByUserId: userId, proposedByRunId: null, status: 'active',
      name: 'Team handover', description: null,
      steps: [{ title: 'Search', instructions: 'Check arrivals.' }] })
    const otherProject = await prisma.project.create({ data: {
      organizationId, name: 'Other team project',
    } })
    const otherTeam = await prisma.team.create({ data: {
      projectId: otherProject.id, name: 'Other team',
    } })
    const otherTeamTemplate = await createAgentTodoTemplate(prisma, { agentId: agent.id,
      organizationId, teamId: otherTeam.id, principalUserId: null, authorType: 'user',
      createdByUserId: userId, proposedByRunId: null, status: 'active',
      name: 'Other team handover', description: null,
      steps: [{ title: 'Search', instructions: 'Only for other team.' }] })
    await assert.rejects(prisma.agentTodo.create({ data: { agentId: agent.id,
      organizationId, teamId: team.id, principalUserId: userId,
      templateId: otherTeamTemplate.id, templateVersion: otherTeamTemplate.version,
      title: 'Cross-team copy', status: 'open', threadId: thread.id,
      steps: { create: [{ key: 'step', title: 'Search', instructions: 'Cross-team copy', sequence: 0 }] },
    } }), /agent_todo_template_scope_mismatch/)
    const nextRun = await prisma.run.create({ data: { agentId: agent.id,
      threadId: thread.id, status: 'running' } })
    const nextContext = { ...context, run: { ...context.run, id: nextRun.id } }
    const copied = JSON.parse((await runTodoStartTool(nextContext, { templateId: shared.id })).outputPreview)
    assert.equal(copied.visibility, 'private')
    const legacy = await prisma.agentTodo.create({ data: { agentId: agent.id,
      organizationId, teamId: team.id, principalUserId: null,
      title: 'Older team work', status: 'open',
      steps: { create: [{ key: 'step', title: 'Search', instructions: 'Team work', sequence: 0 }] },
    } })
    await assert.rejects(prisma.agentTodo.update({ where: { id: legacy.id },
      data: { teamId: otherTeam.id },
    }), /agent_todo_scope_immutable/)
    const thirdRun = await prisma.run.create({ data: { agentId: agent.id,
      threadId: thread.id, status: 'running' } })
    const thirdContext = { ...context, run: { ...context.run, id: thirdRun.id } }
    await runTodoStartTool(thirdContext, { todoId: legacy.id })
    assert.equal((await prisma.agentTodo.findUniqueOrThrow({ where: { id: legacy.id } })).principalUserId, null)
    await assert.rejects(runTodoStepUpdateTool(thirdContext, {
      todoId: legacy.id, stepKey: 'step', status: 'running', note: 'Private room list',
    }), /Restricted information cannot be saved/)
    await runTodoStepUpdateTool(thirdContext, { todoId: legacy.id,
      stepKey: 'step', status: 'running' })
    await prisma.run.update({ where: { id: thirdRun.id }, data: { status: 'completed' } })
    const fourthRun = await prisma.run.create({ data: { agentId: agent.id,
      threadId: thread.id, status: 'running' } })
    await resolveAgentTodoKickoffPrompt(prisma, { ...context.runContext,
      run: { id: fourthRun.id, threadId: thread.id },
    } as Parameters<typeof resolveAgentTodoKickoffPrompt>[1], {
      actorContext: context.actorContext,
      messageId: randomUUID(), metadata: agentTodoKickoffMetadata(legacy.id), prompt: 'Continue.',
    })
    assert.equal((await prisma.agentTodo.findUniqueOrThrow({ where: { id: legacy.id } })).activeRunId,
      fourthRun.id)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })
    await prisma.$disconnect()
  }
})

dbTest('private agent tools persist progress and reusable templates only for the home owner', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Private todo tools' } })
    await prisma.user.create({ data: { id: userId, email: `${userId}@test.invalid`, displayName: 'Fixture' } })
    const agent = await prisma.agent.create({ data: {
      organizationId, name: 'Private PA fixture', agentKind: 'personal_assistant', todosEnabled: true,
      systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
    } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Fixture project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Fixture team' } })
    const channel = await prisma.channel.create({ data: {
      projectId: project.id, teamId: team.id, organizationId, label: 'Private home', slug: `private-${randomUUID()}`,
      systemChannelType: 'personal_assistant', dmKey: `pa:${organizationId}:${userId}:${team.id}`,
      visibility: 'private', type: 'dm',
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Own work' } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    const events: unknown[] = []
    const context = {
      agentId: agent.id, agentKind: agent.agentKind, channel, prisma,
      actorContext: { actor: { actorType: 'user', actorId: userId },
        tenant: { organizationId: parseOrganizationId(organizationId), teamId: team.id },
        actionContext: { requestId: randomUUID() } },
      run: { id: run.id, threadId: thread.id, messageId: randomUUID() },
      runContext: { agent, channel },
      realtimeTransport: { publishWs: async (...args: unknown[]) => { events.push(args) } },
    } as unknown as BuiltinToolRuntimeContext
    const consumedSources = createConsumedSourceSink()
    consumedSources.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: userId })
    context.consumedSources = consumedSources
    const proposed = await runTodoTemplateProposeTool(context, {
      name: 'Weekly rehearsal', steps: [{ title: 'Prepare', instructions: 'Draft the rehearsal note.' }],
    })
    const template = JSON.parse(proposed.outputPreview)
    assert.equal(template.status, 'active')
    assert.ok(consumedSources.list().some((source) => source.scopeType === 'user' && source.scopeId === userId))
    assert.equal(await prisma.approvalRequest.count({ where: { organizationId } }), 0)
    const persisted = await prisma.agentTodoTemplate.findUniqueOrThrow({ where: { id: template.id } })
    assert.equal(persisted.principalUserId, userId)
    const started = JSON.parse((await runTodoStartTool(context, { templateId: template.id })).outputPreview)
    const progress = JSON.parse((await runTodoStepUpdateTool(context, {
      todoId: started.id, stepKey: started.steps[0].key, status: 'completed', note: 'Draft ready.',
    })).outputPreview)
    assert.equal(progress.steps[0].status, 'completed')
    assert.equal((await prisma.agentTodo.findUniqueOrThrow({ where: { id: started.id } })).principalUserId, userId)
    assert.equal(events.length, 2)
    for (const event of events as Array<[unknown[], unknown]>) {
      assert.deepEqual(event[0], [{ kind: 'user', organizationId, userId }])
    }
    const reused = JSON.parse((await runTodoTemplateProposeTool(context, {
      name: 'Reusable own work', steps: [{ title: 'Repeat', instructions: 'Use the same private steps.' }],
    })).outputPreview)
    assert.equal(reused.status, 'active')
    for (const restricted of [
      { scopeType: 'user', scopeId: randomUUID() },
      { scopeType: 'project', scopeId: project.id },
      { scopeType: 'channel', scopeId: randomUUID() },
    ]) {
      const sink = createConsumedSourceSink()
      sink.add(restricted)
      await assert.rejects(runTodoTemplateProposeTool({ ...context, consumedSources: sink }, {
        name: 'Refused export', steps: [{ title: 'No write', instructions: 'Restricted.' }],
      }), /source restrictions prevent saving this template/)
    }
    for (const author of [null, randomUUID()]) {
      const sink = createConsumedSourceSink()
      sink.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: author })
      await assert.rejects(runTodoTemplateProposeTool({ ...context, consumedSources: sink }, {
        name: 'Refused lineage', steps: [{ title: 'No write', instructions: 'Restricted.' }],
      }), /source restrictions prevent saving this template/)
    }
    const foreignSources = createConsumedSourceSink()
    foreignSources.add({ scopeType: 'project', scopeId: project.id })
    const foreignContext = { ...context, consumedSources: foreignSources }
    const countBefore = await prisma.agentTodo.count({ where: { agentId: agent.id } })
    await assert.rejects(runTodoStartTool(foreignContext, {
      title: 'Restricted copied title', steps: [{ title: 'Copied step', instructions: 'Project material.' }],
    }), /Private checklist text/)
    assert.equal(await prisma.agentTodo.count({ where: { agentId: agent.id } }), countBefore)
    await assert.rejects(runTodoStepUpdateTool(foreignContext, {
      todoId: started.id, stepKey: started.steps[0].key, status: 'pending', note: 'Restricted copied note.',
    }), /Private checklist text/)
    const unchangedSteps = (await prisma.agentTodo.findUniqueOrThrow({ where: { id: started.id }, select: { steps: true } })).steps as Array<{ status: string; note: string | null }>
    const unchangedStep = unchangedSteps[0]!
    assert.equal(unchangedStep.status, 'completed')
    assert.equal(unchangedStep.note, 'Draft ready.')
    await runTodoStepUpdateTool(foreignContext, {
      todoId: started.id, stepKey: started.steps[0].key, status: 'completed',
    })
    assert.ok(foreignSources.list().some((source) => source.scopeType === 'user' && source.scopeId === userId))
    const nextThread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Own reuse' } })
    const nextRun = await prisma.run.create({ data: { agentId: agent.id, threadId: nextThread.id, status: 'running' } })
    const nextContext = { ...foreignContext,
      run: { ...context.run, id: nextRun.id, threadId: nextThread.id },
    }
    await assert.rejects(runTodoStartTool(nextContext, {
      templateId: template.id, title: 'Restricted copied title',
    }), /Private checklist text/)
    assert.equal(await prisma.agentTodo.count({ where: { agentId: agent.id } }), countBefore)
    await runTodoStartTool(nextContext, { templateId: template.id })
    const other = { ...context, actorContext: { ...context.actorContext,
      actor: { actorType: 'user', actorId: randomUUID() } } } as BuiltinToolRuntimeContext
    await assert.rejects(runTodoTemplateProposeTool(other, {
      name: 'Wrong person', steps: [{ title: 'No write', instructions: 'Must refuse.' }],
    }), /own agent conversation/)
    await assert.rejects(runTodoStartTool(other, { templateId: template.id }), /own agent conversation/)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})

test('private realtime invalidation never targets an organization, agent or channel audience', async () => {
  const organizationId = randomUUID()
  const principalUserId = randomUUID()
  const messages: unknown[] = []
  const transport = {
    publishWs: async (...args: unknown[]) => { messages.push(args) },
  } as unknown as Parameters<typeof publishAgentTodoUpdated>[0]
  await publishAgentTodoUpdated(transport, {
    organizationId, principalUserId, agentId: randomUUID(), channelId: randomUUID(), teamId: randomUUID(),
    todoId: randomUUID(),
  })
  assert.deepEqual((messages[0] as unknown[])[0], [{ kind: 'user', organizationId, userId: principalUserId }])
})
