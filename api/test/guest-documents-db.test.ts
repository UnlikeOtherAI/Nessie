import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { attachGuestReach, type GuestReach } from '@nessie/db'
import {
  canReadSpace, canWriteSpace, ensureMyDocsSpace, loadGuestSpaceViewer, readableKnowledgeSpaceWhere,
} from '@nessie/knowledge'
import { resolveDisclosureViewer } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { buildScopeChain } from '@nessie/team-admin'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const guestRequest = (organizationId: string, userId: string, reach: { teamId: string; projectIds: string[] }) => {
  const actorContext = {
    actor: { actorType: 'user', actorId: userId, roles: [] },
    tenant: { organizationId, teamId: '00000000-0000-0000-0000-000000000000' },
    actionContext: {},
  } as unknown as AuthorizedActionContext
  attachGuestReach(actorContext.tenant, reach)
  return actorContext
}

test('a guest works under the rules of the team their projects are in', () => {
  const teamId = randomUUID()
  const chain = buildScopeChain(guestRequest(randomUUID(), randomUUID(), { teamId, projectIds: [randomUUID()] }))
  assert.ok(chain.scopeIds.includes(teamId))
})

/**
 * A project guest's documents against a real database
 * (docs/plans/2026-12-17-project-guests): the spaces of their projects the
 * ordinary rules open to a project member, never another project's, a private
 * space, or an agent's documents; their own My Docs filed in their project;
 * and a disclosure viewer that reads their projects and rooms, never the team.
 */
dbTest('a guest reads and writes only the documents of their projects', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `guest-docs-${randomUUID()}` } })
  const users: string[] = []
  t.after(async () => {
    try {
      await prisma.knowledgeSpace.deleteMany({ where: { organizationId: organization.id } })
      await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
      await prisma.channel.deleteMany({ where: { organizationId: organization.id } })
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: users } } })
    } finally { await prisma.$disconnect() }
  })
  const user = async (name: string) => {
    const created = await prisma.user.create({ data: { displayName: name, email: `${randomUUID()}@example.test` } })
    users.push(created.id)
    return created.id
  }
  const owner = await user('Owner')
  const guest = await user('Guest')
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Team' } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Team' } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  const project = (name: string) => prisma.project.create({
    data: { organizationId: organization.id, teamId: team.id, name, visibility: 'public' },
  }).then((row) => row.id)
  const shared = await project('Shared')
  const other = await project('Other')
  await prisma.projectMember.create({ data: { projectId: shared, userId: guest } })
  const reach: GuestReach = { kind: 'projects', teamId: team.id, projectIds: [shared] }

  const agent = await prisma.agent.create({ data: {
    organizationId: organization.id, teamId: team.id, name: 'Helper', role: 'assistant', visibility: 'team',
  } })
  const space = (name: string, projectId: string, extra: Record<string, unknown> = {}) =>
    prisma.knowledgeSpace.create({ data: {
      organizationId: organization.id, projectId, name, createdBy: owner, visibility: 'project', ...extra,
    } }).then((row) => row.id)
  const projectDocs = await space('Project docs', shared)
  const sharedOpen = await space('Open in shared', shared, { visibility: 'organization' })
  const privateDocs = await space('Owner private', shared, { visibility: 'private' })
  const agentHome = await space('Helper home', shared, { ownerAgentId: agent.id, visibility: 'private' })
  const elsewhere = await space('Open elsewhere', other, { visibility: 'organization' })

  const viewer = await loadGuestSpaceViewer(prisma, organization.id, guest, reach)
  const where = readableKnowledgeSpaceWhere(organization.id, viewer)
  assert.ok(where)
  const listed = await prisma.knowledgeSpace.findMany({ where, select: { id: true } })
  assert.deepEqual(listed.map((row) => row.id).sort(), [projectDocs, sharedOpen].sort())

  const facts = async (id: string) => {
    const row = await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id }, include: { members: true } })
    return {
      ...row,
      memberUserIds: row.members.flatMap((member) => member.userId ? [member.userId] : []),
      memberAgentIds: row.members.flatMap((member) => member.agentId ? [member.agentId] : []),
    }
  }
  assert.equal(canReadSpace(await facts(projectDocs), viewer), true)
  assert.equal(canWriteSpace(await facts(projectDocs), viewer), true)
  for (const hidden of [privateDocs, agentHome, elsewhere]) {
    assert.equal(canReadSpace(await facts(hidden), viewer), false, 'private, an agent home or another project')
  }

  const mine = await ensureMyDocsSpace(prisma, {
    organizationId: organization.id, projectId: shared, teamId: reach, userId: guest,
  })
  const myDocs = await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: mine.spaceId } })
  assert.equal(myDocs.projectId, shared)
  assert.equal(canReadSpace(await facts(mine.spaceId), viewer), true)

  const room = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: shared, teamId: team.id, visibility: 'public', label: 'Room',
    slug: `room-${randomUUID().slice(0, 8)}`,
  } })
  await prisma.channelMember.create({ data: { channelId: room.id, userId: guest } })
  const disclosure = await resolveDisclosureViewer(prisma, organization.id, guest, {
    sourceActor: guestRequest(organization.id, guest, { teamId: team.id, projectIds: [shared] }), teamId: null,
  })
  assert.equal(disclosure.kind, 'user')
  const scopes = disclosure.kind === 'user' ? disclosure.scopes.map((row) => `${row.scopeType}:${row.scopeId}`) : []
  assert.deepEqual(scopes.sort(), [`channel:${room.id}`, `project:${shared}`, `user:${guest}`].sort())
})
