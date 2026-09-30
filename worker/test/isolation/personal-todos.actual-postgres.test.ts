import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { runTodoStartTool, runTodoStepUpdateTool, runTodoTemplateProposeTool } from '../../src/run/pa-tools/todos.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { notificationWorkerFixture } from '../helpers/notification-worker-fixture.js'

test('private agent tools persist progress and reusable templates only for the original home owner', async () => {
  const f = await notificationWorkerFixture()
  const organizationId = f.org.id, userId = f.author.userId
  const prisma = f.prisma
  try {
    const own = { organizationId, teamId: f.teams[0]!.id, isolationState: 'active' }
    const agent = await f.fixture.agent.create({ data: {
      ...own, name: 'Private PA fixture', agentKind: 'personal_assistant', todosEnabled: true,
      ownerUserId: userId, visibility: 'private',
      systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
    } })
    const project = await f.fixture.project.create({ data: { ...own, name: 'Private todo home', channelRoot: true } })
    const channel = await f.fixture.channel.create({ data: {
      ...own, projectId: project.id, label: 'Private home', slug: `private-${randomUUID()}`,
      systemChannelType: 'personal_assistant', dmKey: `pa:${organizationId}:${userId}`,
      visibility: 'private', type: 'dm',
    } })
    await f.fixture.channelMember.create({ data: { ...own, channelId: channel.id, userId } })
    await f.run(() => f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id,
      principalUserId: userId } }))
    const thread = await f.fixture.thread.create({ data: { ...own, channelId: channel.id, title: 'Own work' } })
    const run = await f.fixture.run.create({ data: { ...own, agentId: agent.id, threadId: thread.id,
      status: 'running', principalUserId: userId, executorToken: randomUUID() } })
    const message = await f.fixture.message.create({ data: { ...own, threadId: thread.id,
      userId, content: 'Start own private checklist.', role: 'user' } })
    const task = await f.fixture.task.create({ data: {
      ...own, agentId: agent.id, projectId: project.id, runId: run.id,
    } })
    const events: unknown[] = []
    const context = {
      agentId: agent.id, agentKind: agent.agentKind, channel, prisma,
      actorContext: { actor: { actorType: 'user', actorId: userId },
        tenant: { organizationId, teamId: own.teamId, projectId: project.id },
        actionContext: { requestId: randomUUID() } },
      run: { id: run.id, threadId: thread.id, messageId: message.id },
      runContext: { agent, channel },
      realtimeTransport: { publishWs: async (...args: unknown[]) => { events.push(args) } },
    } as unknown as BuiltinToolRuntimeContext
    const consumedSources = createConsumedSourceSink()
    consumedSources.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: userId })
    context.consumedSources = consumedSources
    const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext: context.actorContext,
      agentId: agent.id, messageId: message.id, runId: run.id, taskId: task.id, threadId: thread.id })
    let templateId = ''
    await f.runExecution(payload, async () => {
      const proposed = await runTodoTemplateProposeTool(context, {
        name: 'Weekly rehearsal', steps: [{ title: 'Prepare', instructions: 'Draft the rehearsal note.' }],
      })
      const template = JSON.parse(proposed.outputPreview)
      templateId = template.id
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
        }), /restricted material/)
      }
      for (const author of [null, randomUUID()]) {
        const sink = createConsumedSourceSink()
        sink.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: author })
        await assert.rejects(runTodoTemplateProposeTool({ ...context, consumedSources: sink }, {
          name: 'Refused lineage', steps: [{ title: 'No write', instructions: 'Restricted.' }],
        }), /restricted material/)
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
      const other = { ...context, actorContext: { ...context.actorContext,
        actor: { actorType: 'user', actorId: randomUUID() } } } as BuiltinToolRuntimeContext
      await assert.rejects(runTodoTemplateProposeTool(other, {
        name: 'Wrong person', steps: [{ title: 'No write', instructions: 'Must refuse.' }],
      }), /own agent conversation/)
      await assert.rejects(runTodoStartTool(other, { templateId: template.id }), /own agent conversation/)
    })
    const nextThread = await f.fixture.thread.create({ data: { ...own, channelId: channel.id, title: 'Own reuse' } })
    const nextRun = await f.fixture.run.create({ data: { ...own, agentId: agent.id, threadId: nextThread.id,
      status: 'running', principalUserId: userId, executorToken: randomUUID() } })
    const nextTask = await f.fixture.task.create({ data: {
      ...own, agentId: agent.id, projectId: project.id, runId: nextRun.id,
    } })
    const nextPayload = RunExecuteJobPayloadSchema.strict().parse({
      ...payload, runId: nextRun.id, taskId: nextTask.id, threadId: nextThread.id,
    })
    await f.runExecution(nextPayload, async () => {
      await runTodoStartTool({ ...context, run: { ...context.run, id: nextRun.id, threadId: nextThread.id } },
        { templateId })
    })
    await f.runAs(f.recipient, async () => {
      assert.equal(await f.db.agentTodoTemplate.findUnique({ where: { id: templateId } }), null)
      assert.equal(await f.db.agentTodo.count({ where: { agentId: agent.id } }), 0)
    })
  } finally {
    await f.fixture.agentTodoStep.deleteMany({ where: { organizationId } })
    await f.fixture.agentTodo.deleteMany({ where: { organizationId } })
    await f.fixture.agentTodoTemplate.deleteMany({ where: { organizationId } })
    await f.fixture.task.deleteMany({ where: { organizationId } })
    await f.fixture.run.deleteMany({ where: { organizationId } })
    await f.fixture.message.deleteMany({ where: { organizationId } })
    await f.fixture.thread.deleteMany({ where: { organizationId } })
    await f.fixture.agentBinding.deleteMany({ where: { organizationId } })
    await f.fixture.channelMember.deleteMany({ where: { organizationId } })
    await f.fixture.channel.deleteMany({ where: { organizationId } })
    await f.close()
  }
})
