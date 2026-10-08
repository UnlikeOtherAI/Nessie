import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId } from '@nessie/schemas'
import { publishAgentTodoUpdated } from '@nessie/team-admin'
import { runTodoStartTool, runTodoStepUpdateTool, runTodoTemplateProposeTool } from './todos.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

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
    const unchangedStep = await prisma.agentTodoStep.findFirstOrThrow({ where: { todoId: started.id } })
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
