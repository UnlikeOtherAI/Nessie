import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AgentBindingError, bindAgentToChannel, ensureSharedChannelRootInTransaction } from '@nessie/team-admin'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ordinary bindings follow the owning project despite a matching or hidden structural team', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `binding-${randomUUID()}` } })
  t.after(async () => {
    try {
      await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
      await prisma.channel.deleteMany({ where: { organizationId: organization.id } })
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: organization.id } })
    } finally { await prisma.$disconnect() }
  })
  const teams = []
  for (const name of ['A', 'B']) {
    const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: `Team ${name}` } })
    const team = await prisma.team.create({ data: { projectId: anchor.id, name: `Team ${name}` } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
    teams.push(team)
  }
  const ownTeam = teams[0]!
  const foreignTeam = teams[1]!
  const ownRoot = await prisma.$transaction(tx => ensureSharedChannelRootInTransaction(tx, {
    organizationId: organization.id, teamId: ownTeam.id,
  }))
  const foreignRoot = await prisma.$transaction(tx => ensureSharedChannelRootInTransaction(tx, {
    organizationId: organization.id, teamId: foreignTeam.id,
  }))
  const agent = await prisma.agent.create({ data: {
    organizationId: organization.id, teamId: ownTeam.id, name: 'Binding scope', role: 'assistant', visibility: 'team',
  } })
  const ownChannel = await prisma.channel.findFirstOrThrow({ where: {
    projectId: ownRoot.projectId, systemChannelType: null, type: 'standard',
  } })
  assert.equal(ownChannel.teamId, ownRoot.teamId)
  assert.notEqual(ownChannel.teamId, ownTeam.id, 'the canonical factory uses its hidden structural container')
  const saved = await bindAgentToChannel(prisma, {
    agentId: agent.id, channelId: ownChannel.id, organizationId: organization.id,
  })
  assert.ok(saved?.channelIds.includes(ownChannel.id), 'the owning team may bind despite the hidden pointer')

  const foreignGeneral = await prisma.channel.findFirstOrThrow({ where: {
    projectId: foreignRoot.projectId, systemChannelType: null, type: 'standard',
  } })
  const foreignChannel = await prisma.channel.update({ where: { id: foreignGeneral.id }, data: { teamId: ownTeam.id } })
  await assert.rejects(bindAgentToChannel(prisma, {
    agentId: agent.id, channelId: foreignChannel.id, organizationId: organization.id,
  }), (error: unknown) => error instanceof AgentBindingError && error.code === 'AGENT_BINDING_CROSS_TEAM')
  assert.equal(await prisma.agentBinding.count({ where: { agentId: agent.id, channelId: foreignChannel.id } }), 0,
    'refused placement never persists a binding')

  // The current schema refuses this state before any binding can be proposed.
  await assert.rejects(prisma.channel.create({ data: {
    organizationId: organization.id, projectId: null, teamId: ownTeam.id,
    label: 'Ordinary room without an owning project', slug: 'projectless-negative', type: 'standard',
  } }), /channels_project_ownership/)
  assert.equal(await prisma.channel.count({ where: {
    organizationId: organization.id, slug: 'projectless-negative',
  } }), 0, 'the owning-project constraint never persists an ordinary projectless room')
})
