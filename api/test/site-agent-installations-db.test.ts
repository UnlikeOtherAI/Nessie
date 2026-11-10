import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { updateAgentAvatar, updateAgentRecord } from '@nessie/team-admin'
import { agentHoldsExplicitBuiltin, BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'

import {
  createSiteAgentInstallation,
  deleteSiteAgentInstallation,
  findSiteAgentInstallation,
  listSiteAgentInstallations,
  updateSiteAgentInstallation,
} from '../src/services/site-agent-installations.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('draft installations own distinct team agents through retry, edits and deletion', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: `site-agents-${organizationId}` } })
    await prisma.user.create({ data: {
      id: userId, displayName: 'Site admin', email: `${userId}@test.local`,
    } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'admin' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Site agent project' } })
    const [firstTeam, secondTeam] = await Promise.all([
      prisma.team.create({ data: { projectId: project.id, name: 'First team' } }),
      prisma.team.create({ data: { projectId: project.id, name: 'Second team' } }),
    ])
    const actor = (teamId: string): AuthorizedActionContext => ({
      actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
      actionContext: { requestId: randomUUID() },
      tenant: { organizationId, teamId },
    }) as AuthorizedActionContext
    const firstActor = actor(firstTeam.id)
    const secondActor = actor(secondTeam.id)
    const firstInput = { id: randomUUID(), name: 'Shop', frontendOrigin: 'https://shop.example.test',
      instructions: 'Read the checkout label.' }
    const secondInput = { id: randomUUID(), name: 'Support',
      frontendOrigin: 'https://support.example.test', instructions: 'Read ticket status.' }

    const first = await createSiteAgentInstallation(prisma, firstActor, firstInput)
    const replay = await createSiteAgentInstallation(prisma, firstActor, firstInput)
    const second = await createSiteAgentInstallation(prisma, firstActor, secondInput)
    assert.equal(replay.agentId, first.agentId, 'a retry must not create another agent')
    assert.notEqual(second.agentId, first.agentId, 'each installation has its own agent')
    assert.equal((await listSiteAgentInstallations(prisma, firstActor)).length, 2)
    assert.deepEqual(await listSiteAgentInstallations(prisma, secondActor), [])
    assert.equal(await findSiteAgentInstallation(prisma, secondActor, first.id), null)
    assert.equal(await updateAgentRecord(prisma, first.agentId, {
      organizationId, teamId: firstTeam.id, userId,
    }, { organizationId, name: 'Generic replacement' }), null,
    'a known site-agent ID cannot enter the ordinary agent editor')
    assert.equal(await updateAgentAvatar(prisma, first.agentId, {
      organizationId, teamId: firstTeam.id, userId,
    }, null), null, 'a known site-agent ID cannot enter the ordinary avatar editor')
    await assert.rejects(
      createSiteAgentInstallation(prisma, secondActor, firstInput),
      { code: 'SITE_AGENT_INSTALLATION_CONFLICT' },
    )

    const edited = await updateSiteAgentInstallation(prisma, firstActor, first.id, {
      instructions: 'Confirm the saved draft receipt.',
    })
    assert.equal(edited.instructions, 'Confirm the saved draft receipt.')
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: first.agentId } })).systemPrompt,
      edited.instructions)

    const enabled = await updateSiteAgentInstallation(prisma, firstActor, first.id, {
      name: 'Your Guy', conversationEnabled: true,
    })
    assert.equal(enabled.agentId, first.agentId, 'ordinary chat uses the existing website agent')
    assert.equal(enabled.conversationEnabled, true)
    const namedAgent = await prisma.agent.findUniqueOrThrow({ where: { id: first.agentId } })
    assert.equal(namedAgent.name, 'Your Guy')
    assert.equal(agentHoldsExplicitBuiltin(namedAgent, BROWSER_OPEN_TOOL_ID), false,
      'normal conversations and direct MCP tools do not implicitly grant a browser')
    const renamed = await updateAgentRecord(prisma, first.agentId, {
      organizationId, teamId: firstTeam.id, userId,
    }, { organizationId, name: 'Your Guy renamed' })
    assert.equal(renamed?.id, first.agentId, 'explicit opt-in admits ordinary agent settings')
    await updateSiteAgentInstallation(prisma, firstActor, first.id, { instructions: 'Public setup notes only.' })
    const afterSetupEdit = await prisma.agent.findUniqueOrThrow({ where: { id: first.agentId } })
    assert.equal(afterSetupEdit.name, 'Your Guy renamed', 'unchanged setup fields cannot undo a normal agent rename')
    assert.equal(afterSetupEdit.systemPrompt, edited.instructions,
      'setup edits never overwrite an opted-in agent’s private instructions')

    const admitted = await createLocalHumanAuthorityFixture(prisma).prepare(firstActor)
    await deleteSiteAgentInstallation(prisma, admitted, first.id)
    assert.equal(await findSiteAgentInstallation(prisma, firstActor, first.id), null)
    assert.ok((await prisma.agent.findUniqueOrThrow({ where: { id: first.agentId } })).deletedAt)
    assert.equal((await listSiteAgentInstallations(prisma, firstActor))[0]?.id, second.id)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
