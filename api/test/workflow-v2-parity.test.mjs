import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { workflowStarter, WorkflowGraphV2Schema, workflowCommands } from '@nessie/schemas'
import { removeWorkflowNode, workflowDiagram } from '../../admin/src/lib/workflow-designer/graph-v2.ts'
import { prepareWorkflowLocalActor, seedWorkflowInstallation } from '../../worker/test/db/workflow-local-fixture.ts'
import { workflowV2Tools } from '../src/mcp/tools/workflow-v2.ts'
import { registerWorkflowV2Routes } from '../src/routes/workflows/v2.ts'

// Exercise the real handler boundaries and database, with only authentication
// supplied by the local fixture. The canvas projection must remain read-only.
test('paired tool → Admin route → canvas edit → paired tool preserves every graph field',
  { skip: !process.env.DATABASE_URL }, async t => {
    const prisma = new PrismaClient()
    const app = Fastify()
    t.after(async () => { await app.close(); await prisma.$disconnect() })
    const actor = await prepareWorkflowLocalActor(prisma, await seedWorkflowInstallation(prisma))
    let viewer = actor
    registerWorkflowV2Routes(app, { prisma, requireActorContext: () => viewer })
    const admin = async (command, payload, status = 200) => {
      const response = await app.inject({ method: 'POST', url: '/api/v1/workflows/v2/' + command, payload })
      assert.equal(response.statusCode, status, response.body)
      return response.json().data
    }
    const tools = new Map(workflowV2Tools.map(tool => [tool.name, tool]))
    assert.deepEqual([...tools.keys()].sort(), Object.keys(workflowCommands).sort())
    const call = (name, args, scopes = ['boards_read', 'boards_write']) => {
      const tool = tools.get(name)
      assert.deepEqual(Object.keys(tool.inputSchema), Object.keys(workflowCommands[name].schema.shape))
      return tool.run({ prisma, actorContext: actor, scopes }, JSON.parse(JSON.stringify(args)))
    }
    const graph = workflowStarter('CTO Software Factory')
    const creation = { graph, name: 'Review flow', idempotencyKey: randomUUID() }
    await assert.rejects(call('workflow_create', creation, ['boards_read']), { name: 'McpScopeError' })
    const created = await call('workflow_create', creation)
    assert.equal((await call('workflow_create', creation)).id, created.id)
    const ref = { definitionId: created.id }
    const read = await admin('workflow_get', ref)
    assert.deepEqual(read.graph, graph)
    const edited = WorkflowGraphV2Schema.parse(read.graph)
    const diagram = workflowDiagram(edited)
    assert.equal(diagram.nodes.length, graph.nodes.length + graph.monitors.length)
    assert.equal(diagram.nodes.filter(n => n.id === 'review').length, 1)
    assert.ok(diagram.layouts.some(line => line.watches))
    assert.equal(diagram.layouts.filter(line => line.loop).length, graph.loops.length)
    const removed = removeWorkflowNode(edited, 'writer')
    assert.equal(removed.loops.length, 0)
    assert.deepEqual(removed.nodes.find(n => n.id === 'review').modelPlan.guardRails.crossFamilyAgainstStepIds, [])
    assert.ok(removeWorkflowNode(edited, 'review').loops.every(l => !l.invalidateNodesOnReturn.includes('review')))
    assert.deepEqual(edited, graph)
    edited.layout = Object.fromEntries(diagram.nodes.map(({ id, x, y }) => [id, { x, y }]))
    edited.layout.review.x += 24
    edited.nodes.find(node => node.id === 'review').modelPlan.scenarios[0].participants[0].fallbacks.push(
      { model: 'alternate', effort: 'high' })
    const update = { ...ref, name: created.name, graph: edited, expectedVersion: read.version, idempotencyKey: randomUUID() }
    const saved = await admin('workflow_update', update)
    assert.equal(saved.version, created.version + 1)
    await admin('workflow_update', { ...update, idempotencyKey: randomUUID() }, 409)
    assert.deepEqual((await call('workflow_get', ref)).graph, edited)
    const revision = await call('workflow_publish', { ...ref, expectedVersion: saved.version, idempotencyKey: randomUUID() })
    assert.deepEqual((await admin('workflow_revision_get', { revisionId: revision.id })).graph, edited)
    viewer = { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } }
    await admin('workflow_get', ref, 409)
  })
