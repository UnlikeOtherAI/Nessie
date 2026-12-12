import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId } from '@nessie/schemas'

import { runTodoStartTool, runTodoStepUpdateTool } from './todos.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/**
 * Counted to-do steps (docs/plans/2026-10-05-finance-agent §3). `progress` is
 * stored beside the note and returned on the step. The model's count is a
 * payload, so it follows the same source restriction as the note and unit.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('todo_step_update records bounded counts and refuses private measurements from mixed sources', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Counted steps' } })
    await prisma.user.create({ data: { id: userId, email: `${userId}@test.invalid`, displayName: 'Counter' } })
    const agent = await prisma.agent.create({ data: {
      organizationId, name: 'Counting PA', agentKind: 'personal_assistant', todosEnabled: true,
      systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
    } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Counting project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Counting team' } })
    const channel = await prisma.channel.create({ data: {
      projectId: project.id, teamId: team.id, organizationId, label: 'Home', slug: `home-${randomUUID()}`,
      systemChannelType: 'personal_assistant', dmKey: `pa:${organizationId}:${userId}:${team.id}`,
      visibility: 'private', type: 'dm',
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'VAT' } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    const ownSources = createConsumedSourceSink()
    ownSources.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: userId })
    const context = {
      agentId: agent.id, agentKind: agent.agentKind, channel, consumedSources: ownSources, prisma,
      actorContext: { actor: { actorType: 'user', actorId: userId },
        tenant: { organizationId: parseOrganizationId(organizationId), teamId: team.id },
        actionContext: { requestId: randomUUID() } },
      run: { id: run.id, threadId: thread.id, messageId: randomUUID() },
      runContext: { agent, channel },
      realtimeTransport: { publishWs: async () => undefined },
    } as unknown as BuiltinToolRuntimeContext
    const started = JSON.parse((await runTodoStartTool(context, {
      steps: [{ instructions: 'Read three years of orders.', key: 'ebay', title: 'eBay orders' }],
      title: 'VAT catch-up',
    })).outputPreview)
    const update = (sinkContext: BuiltinToolRuntimeContext, args: Record<string, unknown>) =>
      runTodoStepUpdateTool(sinkContext, { stepKey: 'ebay', todoId: started.id, ...args })
    const stored = async () => ((await prisma.agentTodo.findUniqueOrThrow({ where: { id: started.id }, select: { steps: true } })).steps as Array<{ progress: unknown }>)[0]?.progress

    const counted = JSON.parse((await update(context, {
      progress: { done: 37, failed: 3, total: 61, unit: 'orders' }, status: 'running',
    })).outputPreview)
    assert.deepEqual(counted.steps[0].progress, { done: 37, failed: 3, total: 61, unit: 'orders' })
    assert.deepEqual(await stored(), { done: 37, failed: 3, total: 61, unit: 'orders' })

    // A count past its total is refused in words the agent can act on, and changes nothing.
    await assert.rejects(update(context, { progress: { done: 62, total: 61 }, status: 'running' }),
      /progress: .*at most 61/)
    await assert.rejects(update(context, { progress: { done: 1, failed: 70, total: 61 }, status: 'running' }),
      /at most 61/)
    await assert.rejects(update(context, { progress: { done: -1 }, status: 'running' }), /progress/)
    await assert.rejects(update(context, { progress: { done: 1, percent: 2 }, status: 'running' }), /progress/)
    assert.deepEqual(await stored(), { done: 37, failed: 3, total: 61, unit: 'orders' })

    // After reading somebody else's material, neither counts nor words can
    // enter this owner's private checklist.
    const foreign = createConsumedSourceSink()
    foreign.add({ scopeType: 'project', scopeId: project.id })
    const restricted = { ...context, consumedSources: foreign } as BuiltinToolRuntimeContext
    await assert.rejects(update(restricted, {
      progress: { done: 40, failed: 3, total: 61 }, status: 'running',
    }), /Private checklist text/)
    assert.deepEqual(await stored(), { done: 37, failed: 3, total: 61, unit: 'orders' })
    await assert.rejects(update(restricted, { progress: { done: 41, total: 61, unit: 'orders' }, status: 'running' }),
      /Private checklist text/)
    assert.deepEqual(await stored(), { done: 37, failed: 3, total: 61, unit: 'orders' })

    // Without a count the step keeps the last one.
    await update(context, { status: 'completed' })
    assert.deepEqual(await stored(), { done: 37, failed: 3, total: 61, unit: 'orders' })

    const otherRun = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    await assert.rejects(update({ ...context, run: { ...context.run, id: otherRun.id } }, {
      progress: null, status: 'completed',
    }), /not actively owned/)
    assert.deepEqual(await stored(), { done: 37, failed: 3, total: 61, unit: 'orders' })

    // Clearing is structural too; it carries no private words and retains the existing ownership fence.
    const cleared = JSON.parse((await update(restricted, { progress: null, status: 'completed' })).outputPreview)
    assert.equal(cleared.steps[0].progress, null)
    assert.equal(await stored(), null)
    assert.equal(cleared.steps[0].status, 'completed')
    await update(context, { status: 'completed' })
    assert.equal(await stored(), null, 'omission preserves the explicit clear')
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
