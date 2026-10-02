import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { readSpecialistTeamRef } from '@nessie/schemas'
import { loadAgentSpecialistGraph } from '@nessie/team-admin'
import {
  runAgentSpecialistsPresentTool, runAgentSpecialistsReadTool,
  runAgentSpecialistsRemoveTool, runAgentSpecialistsSetTool,
} from '../../src/run/pa-tools/agent-specialists.js'
import { buildContext, cleanup, seed } from './agent-handoff-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Designer tools save, disclose and present the same authorized ordinary-agent graph', async () => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  try {
    await prisma.agent.update({ where: { id: team.agentId }, data: {
      ownerUserId: team.ownerId, visibility: 'private',
    } })
    const specialist = await prisma.agent.create({ data: {
      name: 'Private documentation researcher', role: 'Find source evidence',
      organizationId: team.organizationId, ownerUserId: team.ownerId, teamId: team.teamId,
      visibility: 'private', provider: 'openai', model: 'configured-research-model',

      systemPrompt: 'Read the assigned documentation and return sources.',
      toolPolicy: { web_search: false },
    } })
    const context = buildContext(prisma, team)
    const relationship = { coordinatorAgentId: team.agentId, specialistAgentId: specialist.id }
    const saved = await runAgentSpecialistsSetTool(context, {
      ...relationship, purpose: 'Read documentation, then return citations for review.', enabled: true,
    })
    assert.equal(JSON.parse(saved.outputPreview).saved, true)
    assert.equal(saved.outputPreview.includes(specialist.name), false)
    const read = await runAgentSpecialistsReadTool(context, { coordinatorAgentId: team.agentId })
    const graph = JSON.parse(read.outputPreview).graph
    assert.equal(graph.edges.length, 1)
    assert.equal(graph.nodes.find((node: { agentId: string }) => node.agentId === specialist.id)?.model,
      'configured-research-model')
    assert.ok(context.consumedSources!.list().some((scope) => scope.scopeType === 'agent' && scope.scopeId === specialist.id))

    // A presentation read supplies no labels to the model or the stored chat;
    // each viewer resolves the pointer through the ordinary graph service.
    const presented = await runAgentSpecialistsPresentTool(buildContext(prisma, team), {
      coordinatorAgentId: team.agentId,
    })
    assert.equal(presented.deliveredToConversation, true)
    const message = await prisma.message.findFirstOrThrow({ where: { threadId: team.threadId, role: 'assistant' } })
    const reference = readSpecialistTeamRef(message.metadata)
    assert.ok(reference)
    assert.equal(reference.rootAgentId, team.agentId)
    assert.equal(reference.revision, graph.revision)
    assert.equal(JSON.stringify(message).includes(specialist.name), false)
    const reloaded = await loadAgentSpecialistGraph(prisma, context.actorContext, team.agentId, {
      revision: reference.revision,
    })
    assert.deepEqual(reloaded.edges, graph.edges)

    const other = buildContext(prisma, team, { actorUserId: team.memberId })
    await assert.rejects(runAgentSpecialistsSetTool(other, {
      ...relationship, purpose: 'Unauthorized replacement', enabled: true,
    }))
    await runAgentSpecialistsRemoveTool(context, relationship)
    assert.equal(await prisma.agentSpecialist.count({ where: { coordinatorAgentId: team.agentId } }), 0)
    const retained = await prisma.agent.findUniqueOrThrow({ where: { id: specialist.id } })
    assert.equal(retained.parentAgentId, null)
    assert.equal(retained.systemPrompt, specialist.systemPrompt)
    assert.deepEqual(retained.toolPolicy, { web_search: false })
  } finally {
    await cleanup(prisma, team)
    await prisma.$disconnect()
  }
})
