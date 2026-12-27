import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { McpScopeError } from '../src/mcp/scopes.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { channelMembershipTools } from '../src/mcp/tools/channel-membership.js'

/** Leaving a channel from a connected program, over the service the page uses. */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const leave = channelMembershipTools().find((tool) => tool.name === 'nessie_channels_leave')!

test('leaving a channel is offered beside the other Channels tools', () => {
  const section = nessieMcpToolSections().find((entry) => entry.id === 'channels-inbox')!
  assert.ok(section.tools.some((tool) => tool.name === 'nessie_channels_leave'))
  assert.equal(leave.effect, 'delete')
})

test('leaving a channel needs channels_write before anything is read', async () => {
  const context = { scopes: ['channels_read'] } as unknown as McpToolContext
  await assert.rejects(() => leave.run(context, { channelId: randomUUID() }), McpScopeError)
})

runDatabaseTest('DB: leaving removes only the person’s own membership and keeps the page’s refusals', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const org = await prisma.organization.create({ data: { name: `leave-org-${suffix}` } })
  const [ada, ben] = await Promise.all(['ada', 'ben'].map((name) => prisma.user.create({
    data: { displayName: name, email: `${name}-${suffix}@leave.test` },
  })))
  await prisma.organizationMember.createMany({
    data: [ada, ben].map((user) => ({ organizationId: org.id, userId: user.id, role: 'member' })),
  })
  const project = await prisma.project.create({ data: { name: `Proj-${suffix}`, organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: `Team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ada, ben].map((user) => ({ teamId: team.id, userId: user.id })) })
  const room = await prisma.channel.create({
    data: {
      organizationId: org.id, projectId: project.id, teamId: team.id,
      label: `leave-room-${suffix}`, slug: `leave-room-${suffix}`, visibility: 'protected',
      members: { create: [{ userId: ada.id }, { userId: ben.id }] },
    },
  })
  const direct = await prisma.channel.create({
    data: {
      organizationId: org.id, projectId: project.id, teamId: team.id, type: 'dm', visibility: 'private',
      dmKey: [org.id, team.id, ...[ada.id, ben.id].sort()].join(':'), label: `leave-dm-${suffix}`,
      members: { create: [{ userId: ada.id }, { userId: ben.id }] },
    },
  })
  t.after(async () => {
    await prisma.auditLog.deleteMany({ where: { organizationId: org.id } })
    await prisma.channel.deleteMany({ where: { id: { in: [room.id, direct.id] } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ada.id, ben.id] } } })
    await prisma.$disconnect()
  })

  const published: unknown[] = []
  const context = {
    prisma,
    scopes: ['channels_write'],
    realtime: { publishWs: async (_scopes: unknown, message: unknown) => { published.push(message) } },
    actorContext: {
      actor: { actorId: ada.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: { agentCredentialId: randomUUID(), requestId: `leave-${suffix}` },
    },
  } as unknown as McpToolContext

  assert.deepEqual(await leave.run(context, { channelId: room.id }), { left: true, channelId: room.id })
  const members = await prisma.channelMember.findMany({ where: { channelId: room.id }, select: { userId: true } })
  assert.deepEqual(members, [{ userId: ben.id }])
  assert.deepEqual(published, [{ event: 'directory.updated', data: { kind: 'channel', id: room.id } }])
  const records = await prisma.auditLog.findMany({
    where: { organizationId: org.id, action: 'channel.member_removed' }, select: { actorId: true },
  })
  assert.deepEqual(records, [{ actorId: ada.id }])

  // Already gone, and a protected room: the same answer as a channel that does not exist.
  assert.equal((await leave.run(context, { channelId: room.id }) as { code: string }).code, 'CHANNEL_NOT_FOUND')
  assert.equal(
    (await leave.run(context, { channelId: direct.id }) as { code: string }).code,
    'CHANNEL_DM_MEMBERS_FIXED',
  )
  assert.equal(await prisma.channelMember.count({ where: { channelId: direct.id, userId: ada.id } }), 1)
})
