import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createCanonicalUoaAuthorityFixture } from './canonical-uoa-authority.js'

/** Product references only; every person and membership comes from the signed UOA fixture. */
export const seedRunConversationAuthority = async (
  t: TestContext, options: { privateAgent?: boolean; clock?: () => number } = {},
) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const users = await Promise.all(['Owner', 'Colleague', 'Administrator', 'Other team'].map(async name => {
    const user = await prisma.user.create({ data: { email: null, displayName: null } })
    await prisma.user.update({ where: { id: user.id }, data: { uoaSub: `uoa-${user.id}` } })
    return { ...user, name }
  }))
  const [owner, colleague, admin, foreign] = users
  assert.ok(owner && colleague && admin && foreign)
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: null,
    externalOrgId: organization.externalOrgId, externalTeamId: randomUUID() } })
  const otherProject = await prisma.project.create({ data: { organizationId: organization.id, name: 'Other project' } })
  const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: null,
    externalOrgId: organization.externalOrgId, externalTeamId: randomUUID() } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  const people = users.map(user => ({ id: user.id, name: user.name,
    role: user.id === admin.id ? 'admin' as const : 'member' as const,
    teamIds: [user.id === foreign.id ? otherTeam.externalTeamId! : team.externalTeamId!],
  }))
  const authority = await createCanonicalUoaAuthorityFixture(prisma, {
    externalOrgId: organization.externalOrgId!, teams: [
      { externalTeamId: team.externalTeamId!, name: 'Selected team' },
      { externalTeamId: otherTeam.externalTeamId!, name: 'Other team' },
    ],
  }, people, options.clock)
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`
    await authority.close()
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  })
  const actorFor = async (userId = owner.id, selected = team) => {
    const prepared = await authority.prepare(AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId },
      tenant: { organizationId: organization.id, teamId: selected.id },
      actionContext: { requestId: 'run-conversation-authority',
        uoaIdentity: authority.identityFor(userId, selected.externalTeamId!) },
    }))
    assert.ok(prepared.actorContext)
    return prepared.actorContext
  }
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    name: 'Scoped helper', visibility: options.privateAgent ? 'private' : 'team', ownerUserId: owner.id } })
  const channel = await prisma.channel.create({ data: { organizationId: organization.id,
    projectId: project.id, teamId: team.id, label: 'Private work', slug: `private-${randomUUID()}`,
    ...(options.privateAgent ? { type: 'dm', dmKey: `agent:${organization.id}:${owner.id}:${agent.id}` } : {}),
    visibility: 'private', members: { create: { userId: owner.id } } } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  return { prisma, organization, project, otherProject, team, otherTeam, owner, colleague, admin, foreign,
    authority, actorFor, channel, thread, agent, people }
}
