import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { personDmKey, type AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import Fastify from 'fastify'

import { registerUnreadDirectMessageRoutes } from '../src/routes/unread-direct-messages.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 10, minute))

dbTest('Channels > INBOX unread, threads, and mark-read respect team boundary and zero-unread omission', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const viewerId = randomUUID()
  const senderId = randomUUID()
  const realtimeEvents: string[] = []

  try {
    await prisma.organization.create({ data: { id: organizationId, name: `inbox-org-${organizationId}` } })
    await prisma.user.createMany({
      data: [
        { id: viewerId, email: `${viewerId}@test.local`, displayName: 'Viewer' },
        { id: senderId, email: `${senderId}@test.local`, displayName: 'Sender' },
      ],
    })
    await prisma.organizationMember.createMany({
      data: [
        { organizationId, userId: viewerId, role: 'member' },
        { organizationId, userId: senderId, role: 'member' },
      ],
    })

    // Primary team (teamA) + two projects inside teamA + one foreign team (teamB)
    const rootProject = await prisma.project.create({
      data: { name: 'Root', organizationId, channelRoot: true },
    })
    const teamA = await prisma.team.create({
      data: { name: 'Core Team', projectId: rootProject.id },
    })
    const projectAUnread = await prisma.project.create({
      data: { name: 'Launch', avatarEmoji: '🚀', organizationId, teamId: teamA.id },
    })
    const projectARead = await prisma.project.create({
      data: { name: 'Archive Project', organizationId, teamId: teamA.id },
    })
    const foreignProject = await prisma.project.create({
      data: { name: 'Other Team Project', organizationId },
    })
    const teamB = await prisma.team.create({
      data: { name: 'Other Team', projectId: foreignProject.id },
    })
    await prisma.project.update({ where: { id: foreignProject.id }, data: { teamId: teamB.id } })

    const makeRoom = async (input: {
      teamId: string
      projectId: string | null
      label: string
      type: 'standard' | 'dm'
      dmKey?: string
    }) => {
      const ch = await prisma.channel.create({
        data: {
          organizationId,
          teamId: input.teamId,
          projectId: input.projectId,
          label: input.label,
          slug: `${input.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 6)}`,
          type: input.type,
          visibility: input.type === 'dm' ? 'private' : 'public',
          ...(input.dmKey ? { dmKey: input.dmKey } : {}),
          members: {
            create: [
              { userId: viewerId, createdAt: at(0) },
              { userId: senderId, createdAt: at(0) },
            ],
          },
        },
      })
      const thread = await prisma.thread.create({ data: { channelId: ch.id } })
      return { channel: ch, thread }
    }

    const launchGeneral = await makeRoom({
      teamId: teamA.id, projectId: projectAUnread.id, label: 'Launch General', type: 'standard',
    })
    const readRoom = await makeRoom({
      teamId: teamA.id, projectId: projectARead.id, label: 'Quiet Room', type: 'standard',
    })
    const foreignRoom = await makeRoom({
      teamId: teamB.id, projectId: foreignProject.id, label: 'Foreign Room', type: 'standard',
    })
    const sharedRoom = await makeRoom({
      teamId: teamA.id, projectId: rootProject.id, label: 'Town Hall', type: 'standard',
    })
    const dmKey = personDmKey({ organizationId, teamId: teamA.id, userIds: [viewerId, senderId] })
    const dmRoom = await makeRoom({
      teamId: teamA.id, projectId: rootProject.id, label: 'Direct Message', type: 'dm', dmKey,
    })

    // Seed unread messages
    await prisma.message.create({
      data: {
        threadId: launchGeneral.thread.id,
        userId: senderId,
        role: 'user',
        content: 'Launch update ready',
        createdAt: at(10),
      },
    })
    // Also a thread reply inside Launch General for Threads inbox
    const rootMsg = await prisma.message.create({
      data: {
        threadId: launchGeneral.thread.id,
        userId: viewerId,
        role: 'user',
        content: 'Question on launch',
        createdAt: at(5),
      },
    })
    await prisma.messageThreadFollow.create({
      data: { rootMessageId: rootMsg.id, userId: viewerId },
    })
    await prisma.message.create({
      data: {
        threadId: launchGeneral.thread.id,
        rootMessageId: rootMsg.id,
        userId: senderId,
        role: 'user',
        content: 'Here is the answer',
        createdAt: at(12),
      },
    })
    // Foreign team unread message — must NOT appear under teamA
    await prisma.message.create({
      data: {
        threadId: foreignRoom.thread.id,
        userId: senderId,
        role: 'user',
        content: 'Secret teamB note',
        createdAt: at(14),
      },
    })
    // Shared channel unread
    await prisma.message.create({
      data: {
        threadId: sharedRoom.thread.id,
        userId: senderId,
        role: 'user',
        content: 'Company announcement',
        createdAt: at(15),
      },
    })
    // DM unread
    await prisma.message.create({
      data: {
        threadId: dmRoom.thread.id,
        userId: senderId,
        role: 'user',
        content: 'Quick ping',
        createdAt: at(16),
      },
    })
    // Read room message already acknowledged by viewer
    await prisma.message.create({
      data: {
        threadId: readRoom.thread.id,
        userId: senderId,
        role: 'user',
        content: 'Already read',
        createdAt: at(3),
      },
    })
    await prisma.threadReadState.create({
      data: { threadId: readRoom.thread.id, userId: viewerId, lastReadAt: at(4) },
    })

    const actorContext: AuthorizedActionContext = {
      actor: { actorId: viewerId, actorType: 'user', roles: ['member'] },
      actionContext: { requestId: 'channels-inbox-unread-test' },
      tenant: { organizationId, teamId: teamA.id },
    }
    const personDisplays: LivePersonDisplayResolver = {
      invalidateOrganization: () => {},
      resolve: async (_prisma, input) =>
        input.userIds.includes(senderId)
          ? [{
              userId: senderId,
              subject: null,
              displayName: 'Ondra Rafaj',
              email: null,
              avatarUrl: null,
              lifecycle: null,
            }]
          : [],
    }
    const app = Fastify()
    registerUnreadDirectMessageRoutes(app, {
      prisma,
      personDisplays,
      realtimeHub: {
        publishWs: async (_targets, event) => {
          realtimeEvents.push(event.event)
        },
      },
      requireActorContext: () => actorContext,
      requireUserActor: () => true,
    } as unknown as RouteDeps)

    const initialRes = await app.inject({ method: 'GET', url: '/api/v1/messaging/channels/inbox/unread' })
    assert.equal(initialRes.statusCode, 200)
    const initialBody = initialRes.json().data
    assert.equal(initialBody.projects.length, 1, 'only unread project appears; 0-unread and foreign team are omitted')
    assert.equal(initialBody.projects[0].projectId, projectAUnread.id)
    assert.equal(initialBody.projects[0].icon, '🚀')
    assert.equal(initialBody.projects[0].unreadCount, 2)
    assert.equal(initialBody.direct.length, 1)
    assert.equal(initialBody.direct[0].channelId, dmRoom.channel.id)
    assert.equal(initialBody.direct[0].label, 'Ondra Rafaj')
    assert.equal(initialBody.shared.length, 1)
    assert.equal(initialBody.shared[0].channelId, sharedRoom.channel.id)
    assert.equal(initialBody.projectsUnreadTotal, 2)
    assert.equal(initialBody.directUnreadTotal, 1)
    assert.equal(initialBody.sharedUnreadTotal, 1)
    assert.equal(initialBody.threadsUnreadTotal, 1)

    const threadsRes = await app.inject({ method: 'GET', url: '/api/v1/messaging/channels/inbox/threads?unread=true' })
    assert.equal(threadsRes.statusCode, 200)
    assert.equal(threadsRes.json().data.items.length, 1)
    assert.equal(threadsRes.json().data.items[0].latestReply.content, 'Here is the answer')

    // Mark each scope read individually
    assert.equal((await app.inject({
      method: 'POST', url: '/api/v1/messaging/channels/inbox/mark-read', payload: { scope: 'project', projectId: projectAUnread.id },
    })).statusCode, 200)
    assert.equal((await app.inject({
      method: 'POST', url: '/api/v1/messaging/channels/inbox/mark-read', payload: { scope: 'direct' },
    })).statusCode, 200)
    assert.equal((await app.inject({
      method: 'POST', url: '/api/v1/messaging/channels/inbox/mark-read', payload: { scope: 'shared' },
    })).statusCode, 200)
    assert.equal((await app.inject({
      method: 'POST', url: '/api/v1/messaging/channels/inbox/mark-read', payload: { scope: 'threads' },
    })).statusCode, 200)
    assert.ok(realtimeEvents.length >= 3, 'realtime read events fired')

    const afterRes = await app.inject({ method: 'GET', url: '/api/v1/messaging/channels/inbox/unread' })
    assert.equal(afterRes.statusCode, 200)
    const afterBody = afterRes.json().data
    assert.deepEqual(afterBody.projects, [])
    assert.deepEqual(afterBody.direct, [])
    assert.deepEqual(afterBody.shared, [])
    assert.equal(afterBody.projectsUnreadTotal, 0)
    assert.equal(afterBody.directUnreadTotal, 0)
    assert.equal(afterBody.sharedUnreadTotal, 0)
    assert.equal(afterBody.threadsUnreadTotal, 0)
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [viewerId, senderId] } } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
