import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
  type WsScope,
} from '@nessie/schemas'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import {
  readChannelForViewer,
  readChannelRoster,
  searchChannelsForViewer,
} from '../src/services/channel-directory.js'
import { joinPublicChannel, listChannelsForUser } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { searchMessages } from '../src/services/message-search.js'
import { getTask } from '../src/services/tasks.js'

/**
 * Teams in one organisation are wholly independent, at the API's own doors
 * (docs/standards/team-model.md → "The team is the data boundary").
 *
 * One organisation with Team A and Team B, a person in both, an organisation
 * admin, and A-only content: a public project, a public channel in it with a
 * message, and a ticket assigned to the person. With Team B selected every
 * read here answers as if none of it existed — for the admin too — and with
 * Team A selected it all answers.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const canary = `boundarycanary${suffix.slice(0, 8).replace(/[^a-z]/g, 'q')}`
  const organization = await prisma.organization.create({ data: { name: `api-boundary-${suffix}` } })
  const [admin, both] = await Promise.all(['admin', 'both'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `api-boundary-${name}-${suffix}@example.test` } })))
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'admin', userId: admin!.id },
      { organizationId: organization.id, role: 'member', userId: both!.id },
    ],
  })
  const team = async (name: string) => {
    const anchor = await prisma.project.create({ data: { name: `${name} ${suffix}`, organizationId: organization.id } })
    const row = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: anchor.id } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
    await prisma.teamMember.create({ data: { role: 'member', teamId: row.id, userId: both!.id } })
    return row
  }
  const teamA = await team('Team A')
  const teamB = await team('Team B')
  const projectA = await prisma.project.create({
    data: {
      name: `A launch ${suffix}`, organizationId: organization.id, teamId: teamA.id, visibility: 'public',
      members: { create: { role: 'owner', userId: both!.id } },
    },
  })
  const channelA = await prisma.channel.create({
    data: {
      label: 'a-room', slug: `a-room-${suffix}`, organizationId: organization.id,
      projectId: projectA.id, teamId: teamA.id, visibility: 'public',
    },
  })
  const threadA = await prisma.thread.create({ data: { channelId: channelA.id, title: 'General' } })
  await prisma.message.create({
    data: { content: `a ${canary} note`, role: 'user', threadId: threadA.id, userId: both!.id },
  })
  const taskA = await prisma.task.create({
    data: { title: 'A ticket', organizationId: organization.id, projectId: projectA.id, assigneeUserId: both!.id },
  })
  const context = (userId: string, teamId: string, roles: string[]): AuthorizedActionContext => ({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles },
    tenant: { organizationId: parseOrganizationId(organization.id), teamId: parseTeamId(teamId) },
  }) as AuthorizedActionContext
  return {
    adminId: admin!.id, bothId: both!.id, canary, channelAId: channelA.id, context,
    organizationId: organization.id, projectAId: projectA.id, taskAId: taskA.id, teamAId: teamA.id,
    teamBId: teamB.id, threadAId: threadA.id,
    cleanup: async () => {
      await prisma.task.deleteMany({ where: { organizationId: organization.id } })
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [admin!.id, both!.id] } } })
    },
  }
}

runDatabaseTest('with Team B selected, Team A’s project, room, message and ticket are missing', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const helpers = createRequestHelpers(prisma)

  const readers = (teamId: string) => [
    { userId: s.bothId, actor: s.context(s.bothId, teamId, ['member']), admin: false },
    { userId: s.adminId, actor: s.context(s.adminId, teamId, ['admin']), admin: true },
  ]
  for (const reader of readers(s.teamBId)) {
    assert.equal(await helpers.isProjectAccessibleToActor(reader.actor, s.projectAId), false)
    assert.equal(await helpers.canActorModifyProject(reader.actor, s.projectAId), false)
    assert.ok(!(await helpers.listAccessibleProjectIds(reader.actor)).includes(s.projectAId))
    assert.equal(await helpers.getVisibleChannel(reader.userId, s.organizationId, s.channelAId, s.teamBId), null)
    assert.equal(await helpers.canAccessChannelRealtimeEvent({
      channelId: s.channelAId, organizationId: s.organizationId, teamId: s.teamBId, userId: reader.userId,
    }), false)
    const channelScope: WsScope[] = [{ kind: 'channel', channelId: s.channelAId as never }]
    assert.deepEqual(await helpers.filterAuthorizedScopes(reader.userId, s.organizationId, channelScope, s.teamBId), [])
    const channels = await listChannelsForUser(prisma, reader.userId, s.organizationId, {
      selectedTeamId: s.teamBId, teamId: s.teamAId,
    }, true, { isOrganizationAdmin: reader.admin })
    assert.deepEqual(channels.map((channel) => channel.id), [], 'a ?teamId of another team narrows to nothing')
    const directoryViewer = {
      isOrganizationAdmin: reader.admin, organizationId: s.organizationId, teamId: s.teamBId, userId: reader.userId,
    }
    assert.equal(await readChannelForViewer(prisma, directoryViewer, s.channelAId), null)
    assert.equal(await readChannelRoster(prisma, directoryViewer, s.channelAId), null)
    assert.deepEqual(await searchChannelsForViewer(prisma, directoryViewer, { query: 'a-room' }), [])
    assert.equal(await joinPublicChannel(prisma, {
      channelId: s.channelAId, isOrganizationAdmin: reader.admin, organizationId: s.organizationId,
      teamId: s.teamBId, userId: reader.userId,
    }), null)
    assert.equal(await findThreadForUser(prisma, s.threadAId, reader.userId, s.organizationId, s.teamBId), null)
    assert.deepEqual(await searchMessages(prisma, {
      organizationId: s.organizationId, query: s.canary, teamId: s.teamBId, userId: reader.userId, sourceActor: reader.actor,
    }), [])
    assert.equal(await getTask(
      prisma, s.taskAId, s.organizationId, await helpers.taskVisibilityFor(reader.actor), reader.userId, undefined,
      createLivePersonDisplayResolver(),
    ), null)
  }

  // The same people with Team A selected reach all of it.
  for (const reader of readers(s.teamAId)) {
    assert.equal(await helpers.isProjectAccessibleToActor(reader.actor, s.projectAId), true)
    assert.ok(await helpers.getVisibleChannel(reader.userId, s.organizationId, s.channelAId, s.teamAId))
    assert.equal(await helpers.canAccessChannelRealtimeEvent({
      channelId: s.channelAId, organizationId: s.organizationId, teamId: s.teamAId, userId: reader.userId,
    }), true)
    const channels = await listChannelsForUser(prisma, reader.userId, s.organizationId, {
      selectedTeamId: s.teamAId,
    }, false, { isOrganizationAdmin: reader.admin })
    assert.ok(channels.some((channel) => channel.id === s.channelAId))
    const directoryViewer = {
      isOrganizationAdmin: reader.admin, organizationId: s.organizationId, teamId: s.teamAId, userId: reader.userId,
    }
    assert.equal((await readChannelForViewer(prisma, directoryViewer, s.channelAId))?.access, 'full')
    assert.ok(await readChannelRoster(prisma, directoryViewer, s.channelAId))
    assert.ok((await searchChannelsForViewer(prisma, directoryViewer, { query: 'a-room' })).length > 0)
    assert.ok(await findThreadForUser(prisma, s.threadAId, reader.userId, s.organizationId, s.teamAId))
    const found = await searchMessages(prisma, {
      organizationId: s.organizationId, query: s.canary, teamId: s.teamAId, userId: reader.userId, sourceActor: reader.actor,
    })
    assert.ok(found.some((row) => row.channelId === s.channelAId))
    assert.ok(await getTask(
      prisma, s.taskAId, s.organizationId, await helpers.taskVisibilityFor(reader.actor), reader.userId, undefined,
      createLivePersonDisplayResolver(),
    ))
  }
})
