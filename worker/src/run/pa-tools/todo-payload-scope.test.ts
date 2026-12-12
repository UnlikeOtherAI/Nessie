import assert from 'node:assert/strict'
import test from 'node:test'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { runTodoStartTool, runTodoStepUpdateTool } from './todos.js'
import { contextFor, createRun, withDatabase } from './todo-tool-test-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('shared checklist text refuses private conversation sources before any team-visible write', async () => {
  await withDatabase(async (prisma, fixture) => {
    const runId = await createRun(prisma, fixture)
    const context = contextFor(prisma, fixture, runId)
    const privateSources = createConsumedSourceSink()
    privateSources.addPrivateConversationSource({
      sourceAuthorUserId: context.actorContext?.actor.actorId ?? null,
      sourceChannelId: fixture.channelId,
    })
    context.consumedSources = privateSources
    await assert.rejects(runTodoStartTool(context, {
      title: 'Private handover', steps: [{ title: 'Private item', instructions: 'From this DM.' }],
    }), /Restricted information cannot be saved/)
    assert.equal(await prisma.agentTodo.count({ where: { agentId: fixture.agentId } }), 0)

    const cleanRunId = await createRun(prisma, fixture)
    const clean = contextFor(prisma, fixture, cleanRunId)
    const started = JSON.parse((await runTodoStartTool(clean, {
      title: 'Shared work', steps: [{ title: 'Check', instructions: 'Shared instructions.' }],
    })).outputPreview) as { id: string; steps: Array<{ key: string }> }
    const restricted = { ...clean, consumedSources: privateSources }
    await assert.rejects(runTodoStepUpdateTool(restricted, {
      todoId: started.id, stepKey: started.steps[0]!.key, status: 'running', note: 'Private note',
    }), /Restricted information cannot be saved/)
    const unchanged = ((await prisma.agentTodo.findUniqueOrThrow({ where: { id: started.id }, select: { steps: true } })).steps as Array<{ status: string; note: string | null }>)[0]!
    assert.equal(unchanged.status, 'pending')
    assert.equal(unchanged.note, null)

    await assert.rejects(runTodoStepUpdateTool(restricted, {
      todoId: started.id, stepKey: started.steps[0]!.key, status: 'running',
      progress: { done: 1, total: 2 },
    }), /Restricted information cannot be saved/)
    await runTodoStepUpdateTool(restricted, {
      todoId: started.id, stepKey: started.steps[0]!.key, status: 'running',
    })
    const structural = ((await prisma.agentTodo.findUniqueOrThrow({ where: { id: started.id }, select: { steps: true } })).steps as Array<{ status: string; progress: unknown }>)[0]!
    assert.equal(structural.status, 'running')
    assert.equal(structural.progress, null)
  })
})
