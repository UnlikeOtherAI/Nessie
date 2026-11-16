import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createThreadMessage } from '../src/services/message-create.js'

// ─── createThreadMessage: mention alert rows ────────────────────────────────

type AlertCreate = {
  organizationId: string
  userId: string
  kind: string
  messageId: string
  threadId: string
  channelId: string
  actorUserId: string | null
  actorAgentId: string | null
}

const makeMessagePrisma = (input: {
  members: { id: string; displayName: string }[]
}) => {
  const calls = { alertCreates: [] as AlertCreate[] }
  const prisma = {
    thread: {
      findUnique: async () => ({
        channel: {
          id: 'channel-1',
          organization: { externalOrgId: null },
          type: 'standard',
          visibility: 'private',
          adminOnlyPosting: false,
          mandatoryAnnouncements: false,
          organizationId: 'org-1',
          systemChannelType: null,
          agentBindings: [],
          members: input.members.map((member) => ({ user: member })),
        },
      }),
    },
    message: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'message-1',
        threadId: data['threadId'],
        agentId: null,
        userId: data['userId'],
        role: 'user',
        content: data['content'],
        metadata: data['metadata'],
        createdAt: new Date('2026-07-24T12:00:00.000Z'),
        editedAt: null,
        deletedAt: null,
        reactions: [],
        user: {
          id: data['userId'],
          email: 'author@example.com',
          displayName: 'Author One',
          avatarUrl: null,
          avatarAttachmentId: null,
        },
      }),
      update: async () => {
        throw new Error('no agent mentions expected in these fixtures')
      },
    },
    agent: {
      findMany: async () => [],
    },
    userAlert: {
      createMany: async ({ data }: { data: AlertCreate[] }) => {
        calls.alertCreates.push(...data)
        return { count: data.length }
      },
    },
    messageThreadFollow: {
      createMany: async () => ({ count: 0 }),
    },
    $queryRaw: async () => [{ admin_only_posting: false, mandatory_announcements: false }],
    $executeRaw: async () => 1,
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
  } as unknown as PrismaClient
  return { prisma, calls }
}

const members = [
  { id: 'user-1', displayName: 'Author One' },
  { id: 'user-2', displayName: 'Mentioned One' },
  { id: 'user-3', displayName: 'Mentioned Two' },
]

test('createThreadMessage writes a mention alert row per mentioned member, skipping the author', async () => {
  const { prisma, calls } = makeMessagePrisma({ members })

  const result = await createThreadMessage(prisma, {
    content: '@Mentioned One @Mentioned Two @Author One standup in five',
    threadId: 'thread-1',
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') return

  // The self-mention (@Author One) creates no row.
  assert.deepEqual(
    calls.alertCreates.map((alert) => alert.userId).sort(),
    ['user-2', 'user-3'],
  )
  for (const alert of calls.alertCreates) {
    assert.equal(alert.organizationId, 'org-1')
    assert.equal(alert.kind, 'mention')
    assert.equal(alert.messageId, 'message-1')
    assert.equal(alert.threadId, 'thread-1')
    assert.equal(alert.channelId, 'channel-1')
    assert.equal(alert.actorUserId, 'user-1')
    assert.equal(alert.actorAgentId, null)
  }
  assert.deepEqual(result.alertedUserIds.sort(), ['user-2', 'user-3'])
  // The announcement carries the list handed to the alerts and the push; the
  // author's self-mention stays in it, and the open app never announces a
  // person's own message.
  assert.deepEqual([...(result.mentionUserIds ?? [])].sort(), ['user-1', 'user-2', 'user-3'])
})

test('createThreadMessage writes no alert rows for a broadcast mention', async () => {
  const { prisma, calls } = makeMessagePrisma({ members })

  const result = await createThreadMessage(prisma, {
    content: '@channel hello everyone',
    threadId: 'thread-1',
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  assert.equal(calls.alertCreates.length, 0)
  if (result.kind !== 'created') return
  assert.deepEqual(result.alertedUserIds, [])
})

test('createThreadMessage writes no alert rows when nobody is mentioned', async () => {
  const { prisma, calls } = makeMessagePrisma({ members })

  const result = await createThreadMessage(prisma, {
    content: 'plain message, no mentions',
    threadId: 'thread-1',
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  assert.equal(calls.alertCreates.length, 0)
})

