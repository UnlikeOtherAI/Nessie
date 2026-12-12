import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createUserForOrganization } from '../src/sections/identity/services/users.js'

/**
 * Where `POST /api/v1/identity/users` places a new member. Only standard rooms: never a
 * direct message or a system channel, whose membership is bootstrap-owned.
 * Somebody's Personal Assistant DM matters most — a reply there treats its one
 * member as its whole audience (`soleReaderOfChannel`), so a second member
 * would read what the assistant answered from the owner's own mail. Against a
 * real database because the placement is a query over real channel rows.
 */

const suite = 'd7a1'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const teamId = id('00000003')
const ownerId = id('00000010')
const otherId = id('00000011')
const channel = {
  assistantDm: id('00000020'),
  personDm: id('00000021'),
  mailboxRoom: id('00000022'),
  general: id('00000023'),
  privateRoom: id('00000024'),
}
const emails = [`placement-a-${suite}@example.test`, `placement-b-${suite}@example.test`]

const dbTest = process.env.DATABASE_URL ? test : test.skip

const cleanup = async (prisma: PrismaClient) => {
  const created = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })
  const userIds = [ownerId, otherId, ...created.map((user) => user.id)]
  await prisma.channelMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.channel.deleteMany({ where: { organizationId: orgId } })
  await prisma.teamMember.deleteMany({ where: { teamId } })
  await prisma.projectMember.deleteMany({ where: { projectId } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-placement-${suite}` } })
  await prisma.user.createMany({
    data: [
      { displayName: 'Owner', email: `placement-owner-${suite}@example.test`, id: ownerId },
      { displayName: 'Other', email: `placement-other-${suite}@example.test`, id: otherId },
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `project-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `team-${suite}`, projectId } })
  const common = { organizationId: orgId, projectId, teamId }
  const at = (seconds: number) => new Date(Date.UTC(2026, 8, 28, 9, 0, seconds))
  // Created in this order, so the owner's assistant DM is the oldest channel.
  await prisma.channel.create({
    data: {
      ...common, createdAt: at(1), dmKey: `pa:${orgId}:${ownerId}`, id: channel.assistantDm,
      label: 'Personal Assistant', members: { create: { userId: ownerId } },
      systemChannelType: 'personal_assistant', type: 'dm', visibility: 'private',
    },
  })
  await prisma.channel.create({
    data: {
      ...common, createdAt: at(2), dmKey: `${orgId}:${teamId}:${ownerId}:${otherId}`,
      id: channel.personDm, label: 'Direct Message',
      members: { create: [{ userId: ownerId }, { userId: otherId }] },
      type: 'dm', visibility: 'private',
    },
  })
  await prisma.channel.create({
    data: {
      ...common, createdAt: at(3), id: channel.mailboxRoom, label: 'support@',
      slug: `support-${suite}`, systemChannelType: 'agent_email', type: 'standard',
    },
  })
  await prisma.channel.create({
    data: { ...common, createdAt: at(4), id: channel.general, label: 'general', slug: `general-${suite}` },
  })
  await prisma.channel.create({
    data: {
      ...common, createdAt: at(5), id: channel.privateRoom, label: 'leads',
      slug: `leads-${suite}`, visibility: 'private',
    },
  })
}

const membershipsOf = async (prisma: PrismaClient, userId: string) =>
  (await prisma.channelMember.findMany({ where: { userId }, select: { channelId: true } }))
    .map((member) => member.channelId)
    .sort()

dbTest('a new member joins only standard rooms, however they were named', async (t) => {
  const prisma = new PrismaClient()
  t.after(async () => {
    await cleanup(prisma)
    await prisma.$disconnect()
  })
  await cleanup(prisma)
  await seed(prisma)

  const input = { organizationId: orgId, projectId, role: 'member' as const, teamId }

  const named = await createUserForOrganization(prisma, {
    ...input,
    channelIds: Object.values(channel),
    displayName: 'Named',
    email: emails[0]!,
  })
  assert.deepEqual(await membershipsOf(prisma, named.id), [channel.general, channel.privateRoom].sort())

  // With no rooms named, the first standard room — not the oldest channel,
  // which here is the owner's own assistant DM.
  const unnamed = await createUserForOrganization(prisma, {
    ...input,
    displayName: 'Unnamed',
    email: emails[1]!,
  })
  assert.deepEqual(await membershipsOf(prisma, unnamed.id), [channel.general])

  assert.deepEqual(await membershipsOf(prisma, ownerId), [channel.assistantDm, channel.personDm].sort())
  assert.equal(await prisma.channelMember.count({ where: { channelId: channel.assistantDm } }), 1)
})
