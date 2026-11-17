import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { readUserDisplayDirectory } from '../src/routes/users.js'
import type { ShellReadContext } from '../src/routes/shell-operation.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The display people list is the selected team's: a colleague's row names the
 * rooms of that team the reader shares with them, never a room of another team
 * both happen to be in, and never a deleted one. Against a real database because
 * the rule is a relation filter on the channel's project and team.
 */

const suite = 'd15b'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const baseProjectId = id('00000002')
const designId = id('00000003')
const salesId = id('00000004')
const designProjectId = id('00000005')
const salesProjectId = id('00000006')
const viewerId = id('00000010')
const colleagueId = id('00000011')
const designRoomId = id('00000020')
const salesRoomId = id('00000021')
const deletedDesignRoomId = id('00000022')
const userIds = [viewerId, colleagueId]
const channelIds = [designRoomId, salesRoomId, deletedDesignRoomId]

const dbTest = process.env.DATABASE_URL ? test : test.skip

const cleanup = async (prisma: PrismaClient) => {
  await prisma.channel.deleteMany({ where: { id: { in: channelIds } } })
  await prisma.teamMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.project.deleteMany({ where: { id: { in: [designProjectId, salesProjectId] } } })
  await prisma.team.deleteMany({ where: { id: { in: [designId, salesId] } } })
  await prisma.project.deleteMany({ where: { id: baseProjectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-display-${suite}` } })
  await prisma.user.createMany({ data: [
    { id: viewerId, displayName: 'Vera Viewer', email: `display-${suite}-viewer@test.local` },
    { id: colleagueId, displayName: 'Colin Colleague', email: `display-${suite}-colleague@test.local` },
  ] })
  await prisma.organizationMember.createMany({ data: userIds.map(userId => ({
    organizationId: orgId, role: 'member' as const, userId })) })
  await prisma.project.create({ data: { id: baseProjectId, name: `base-${suite}`, organizationId: orgId } })
  await prisma.team.createMany({ data: [
    { id: designId, name: `Design ${suite}`, projectId: baseProjectId },
    { id: salesId, name: `Sales ${suite}`, projectId: baseProjectId },
  ] })
  // Both people are in both teams, so only the room's own team separates the rooms.
  await prisma.teamMember.createMany({ data: [designId, salesId].flatMap(teamId => userIds.map(userId => ({
    role: 'member' as const, teamId, userId }))) })
  await prisma.project.createMany({ data: [
    { id: designProjectId, name: `design-${suite}`, organizationId: orgId, teamId: designId },
    { id: salesProjectId, name: `sales-${suite}`, organizationId: orgId, teamId: salesId },
  ] })
  // A standard room must carry a slug (`channels_standard_slug_required`).
  const room = (roomId: string, name: string, projectId: string, teamId: string) => ({
    id: roomId, label: `${name}-${suite}`, slug: `${name}-${suite}`, organizationId: orgId, projectId, teamId })
  await prisma.channel.createMany({ data: [
    room(designRoomId, 'design-room', designProjectId, designId),
    room(salesRoomId, 'sales-room', salesProjectId, salesId),
    { ...room(deletedDesignRoomId, 'gone-room', designProjectId, designId),
      archivedAt: new Date(), deletedAt: new Date() },
  ] })
  await prisma.channelMember.createMany({ data: channelIds.flatMap(channelId => userIds.map(userId => ({
    channelId, userId }))) })
}

const readAs = async (prisma: PrismaClient, teamId: string) => {
  const actor = {
    actor: { actorType: 'user', actorId: viewerId, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(orgId), teamId: parseTeamId(teamId) },
    actionContext: { requestId: `req-display-${suite}`, teamId: parseTeamId(teamId) },
  } as AuthorizedActionContext
  const read = { actor, input: {}, requestId: `req-display-${suite}`, uoaReadScope: undefined,
    log: { error: () => undefined } } as unknown as ShellReadContext
  // An install with no sign-in provider: its own team rows are the roster.
  const deps = { prisma, uoaIdentityDirectory: {} } as unknown as RouteDeps
  const people = await readUserDisplayDirectory(deps, read)
  return people.find(person => person.id === colleagueId)?.channelIds
}

dbTest('a colleague\'s display row names the selected team\'s live rooms and no other team\'s', async () => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    assert.deepEqual(await readAs(prisma, designId), [designRoomId],
      'in Design: not the Sales room both are in, and not the deleted Design room')
    assert.deepEqual(await readAs(prisma, salesId), [salesRoomId],
      'in Sales: the same two people, the other team\'s room only')
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
})
