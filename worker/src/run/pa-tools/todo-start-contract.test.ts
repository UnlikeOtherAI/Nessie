import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { AGENT_TODO_MAX_STEPS, AgentTodoRecordSchema } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { executeBuiltinTool } from '../tools.js'
import { runTodoStartTool, runTodoStepUpdateTool } from './todos.js'
import { contextFor, createRun, withDatabase } from './todo-tool-test-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const steps = [
  { title: 'Check the attachment', instructions: 'Wait for the attachment before checking it.' },
  { title: 'Prepare the summary', instructions: 'After the check, wait for the requested summary format.' },
]

test('todo_start rejects invalid step shapes and invented associations before any context read', async () => {
  const unreadableContext = new Proxy({} as BuiltinToolRuntimeContext, {
    get: (_target, property) => assert.fail(`Invalid input reached context.${String(property)}`),
  })
  const invalid: Array<{ input: Record<string, unknown>; reason: RegExp }> = [
    { input: { title: 'Pending work', steps: ['Check the attachment', 'Prepare the summary'] },
      reason: /Expected object, received string/ },
    { input: { title: 'Pending work', steps: [{ title: 'Missing instructions' }] }, reason: /Required/ },
    { input: { title: 'Pending work', steps: [] }, reason: /at least 1 element/ },
    { input: { title: 'Pending work', steps: Array.from({ length: AGENT_TODO_MAX_STEPS + 1 }, () => steps[0]!) },
      reason: /at most 50 element/ },
    { input: { title: 'Pending work', steps, todoId: randomUUID() },
      reason: /Use templateId \(optional title\), todoId alone, or title with steps/ },
    { input: { title: 'Pending work', steps, templateId: randomUUID() },
      reason: /Use templateId \(optional title\), todoId alone, or title with steps/ },
    { input: { todoId: 'an-invented-checklist-id' }, reason: /Invalid uuid/ },
    { input: { title: 'Pending work', steps, workbookId: randomUUID() }, reason: /Unrecognized key.*workbookId/ },
    { input: { title: 'Pending work', steps, pageId: randomUUID() }, reason: /Unrecognized key.*pageId/ },
  ]
  for (const { input, reason } of invalid) {
    await assert.rejects(runTodoStartTool(unreadableContext, input), reason)
    const dispatched = await executeBuiltinTool('todo_start', input, {} as BuiltinToolRuntimeContext)
    assert.equal(dispatched.success, false)
    assert.match(dispatched.output, reason)
  }
})

dbTest('new two-step checklists preserve exact titles, order and pending inputs beside unrelated work', async () => {
  await withDatabase(async (prisma, fixture) => {
    const unrelated = await prisma.agentTodo.create({
      data: {
        agentId: fixture.agentId,
        organizationId: fixture.organizationId,
        teamId: fixture.teamId,
        title: 'Earlier setup checklist',
        steps: { create: [{ key: 'setup', title: 'Earlier setup', instructions: 'Unrelated work.', sequence: 0 }] },
      },
    })
    const template = await prisma.agentTodoTemplate.create({
      data: {
        agentId: fixture.agentId,
        organizationId: fixture.organizationId,
        teamId: fixture.teamId,
        name: 'Existing reusable setup',
        status: 'active',
        authorType: 'user',
        steps: [{ key: 'setup', title: 'Setup', instructions: 'Different reusable instructions.' }],
      },
    })
    // These are supplied tool arguments, not a simulation of model intent.
    for (const title of ['Pending work', 'Čekající úkoly — přesně', 'Tareas pendientes', 'Ausstehende Aufgben']) {
      const runId = await createRun(prisma, fixture)
      const context = contextFor(prisma, fixture, runId)
      const started = AgentTodoRecordSchema.parse(JSON.parse((await runTodoStartTool(context, {
        title, steps,
      })).outputPreview))
      assert.equal(started.title, title)
      assert.notEqual(started.id, unrelated.id)
      assert.equal(started.templateId, null)
      assert.equal(started.templateVersion, null)
      assert.equal(started.activeRunId, runId)
      assert.deepEqual(started.steps.map(({ title: stepTitle, instructions, sequence, status }) => ({
        title: stepTitle, instructions, sequence, status,
      })), steps.map((step, sequence) => ({ ...step, sequence, status: 'pending' })))

      const note = 'Waiting for the attachment and summary format.'
      const updated = AgentTodoRecordSchema.parse(JSON.parse((await runTodoStepUpdateTool(context, {
        todoId: started.id, stepKey: started.steps[1]!.key, status: 'pending', note,
      })).outputPreview))
      assert.deepEqual(updated.steps.map((step) => step.status), ['pending', 'pending'])
      const saved = await prisma.agentTodo.findUniqueOrThrow({
        where: { id: started.id }, include: { steps: { orderBy: { sequence: 'asc' } } },
      })
      assert.equal(saved.title, title)
      assert.equal(saved.templateId, null)
      assert.deepEqual(saved.steps.map(({ title: stepTitle, instructions, sequence, status, note: savedNote }) => ({
        title: stepTitle, instructions, sequence, status, note: savedNote,
      })), steps.map((step, sequence) => ({
        ...step, sequence, status: 'pending', note: sequence === 1 ? note : null,
      })))
      assert.ok(saved.steps.every((step) => step.completedAt === null && step.progress === null))
    }
    assert.deepEqual(await prisma.agentTodo.findUniqueOrThrow({ where: { id: unrelated.id } }), unrelated)
    assert.deepEqual(await prisma.agentTodoTemplate.findUniqueOrThrow({ where: { id: template.id } }), template)
    assert.equal(await prisma.agentTodoTemplate.count({ where: { agentId: fixture.agentId } }), 1)
    assert.equal(await prisma.approvalRequest.count({ where: { agentId: fixture.agentId } }), 0)
  })
})
