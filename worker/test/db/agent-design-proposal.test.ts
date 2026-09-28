import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AgentCardSpecSchema } from '@nessie/schemas'

import { runAgentDesignDiscoverTool } from '../../src/run/pa-tools/agent-design-discovery.js'
import { runCardPostTool } from '../../src/run/pa-tools/cards.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { buildContext, cleanup, seed } from './agent-handoff-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('discovery and a proposed operating card create no setup and preserve private discovery provenance', async () => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  try {
    await prisma.project.update({ where: { id: team.projectId }, data: { visibility: 'protected' } })
    const context = buildContext(prisma, team)
    const configuration = async () => ({
      agents: await prisma.agent.count({ where: { organizationId: team.organizationId } }),
      boards: await prisma.board.count({ where: { projectId: team.projectId } }),
      sources: await prisma.boardSource.count({ where: { projectId: team.projectId } }),
      triggers: await prisma.agentTrigger.count({ where: { agent: { organizationId: team.organizationId } } }),
      relationships: await prisma.agentSpecialist.count({
        where: { coordinator: { organizationId: team.organizationId } },
      }),
    })
    const before = await configuration()
    const discovery = await executeBuiltinTool('agent_design_discover', { projectId: team.projectId }, context)
    assert.equal(discovery.success, true, discovery.output)
    const inspection = JSON.parse(discovery.output)
    assert.equal(inspection.projects[0].id, team.projectId)
    assert.deepEqual(inspection.projects[0].boards, [], 'discovery does not lazily create a default board')
    assert.deepEqual(context.consumedSources!.list(), [{ scopeId: team.ownerId, scopeType: 'user' }])
    const card = AgentCardSpecSchema.parse({
      schemaVersion: 1,
      title: 'Pub purchasing proposal',
      message: 'Check stock and prepare a basket; ordering is outside this proposal.',
      blocks: [{
        type: 'diagram',
        nodes: [
          { id: 'purchasing', label: 'Purchasing', kind: 'agent', status: 'needs_setup', detail: 'Proposed specialist.' },
          {
            id: 'inventory', label: 'Stock system', kind: 'system', systemScope: 'external', status: 'unverified',
            detail: 'No account or event support has been verified; ask which inventory system is used.',
          },
        ],
        edges: [{
          from: 'purchasing', to: 'inventory', kind: 'read', label: 'Check stock', status: 'unverified',
          detail: 'Connector or scheduled browser check needs verification; no webhook is promised.',
        }],
      }],
      actions: [
        { key: 'accept', label: 'Accept', submits: true, style: 'primary' },
        { key: 'edit', label: 'Edit', submits: false, style: 'secondary' },
        { key: 'decline', label: 'Decline', submits: false, style: 'secondary' },
      ],
    })
    const posted = await runCardPostTool(context, { card, respondents: { userIds: [team.ownerId] } })
    const result = JSON.parse(posted.outputPreview)
    assert.equal(posted.deliveredToConversation, true)
    const stored = await prisma.agentCard.findUniqueOrThrow({ where: { id: result.cardId } })
    assert.equal(stored.status, 'open')
    assert.deepEqual(AgentCardSpecSchema.parse(stored.spec), card)
    const message = await prisma.message.findUniqueOrThrow({ where: { id: result.messageId } })
    assert.match(message.content, /Proposed operating plan \(not applied\)/)
    assert.match(message.content, /no webhook is promised/)
    assert.deepEqual(await prisma.messageBasisScope.findMany({
      where: { messageId: result.messageId }, select: { scopeId: true, scopeType: true },
    }), [{ scopeId: team.ownerId, scopeType: 'user' }])
    assert.deepEqual(await configuration(), before, 'posting a review card changes no configuration')
    const unattended = buildContext(prisma, team, { interactive: false })
    await assert.rejects(runAgentDesignDiscoverTool(unattended, {}), /live turn/)
    await assert.rejects(runAgentDesignDiscoverTool(buildContext(prisma, team, {
      actorUserId: team.memberId, effectiveUserId: team.ownerId,
    }), {}), /person making this request/)
    await assert.rejects(runAgentDesignDiscoverTool(buildContext(prisma, team, {
      actorUserId: team.memberId,
    }), { projectId: team.projectId }), /not accessible/)
  } finally {
    await cleanup(prisma, team)
    await prisma.$disconnect()
  }
})
