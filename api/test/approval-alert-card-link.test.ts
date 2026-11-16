import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { listUserAlerts } from '../src/services/alerts.js'

// An approval row opens the reader's own copy of its card: the alert keeps
// only the room it was raised in, which a paired agent's request does not
// have and an owner outside that room cannot open (alert-approval-cards.ts).
const APPROVAL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ORIGIN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

type Card = { id: string; channelId: string; label: string; member: boolean; approvalId?: string }

const read = async (row: Record<string, unknown>, cards: Card[]) => {
  const asked: unknown[] = []
  const alert = {
    id: 'alert', kind: 'approval_requested', approvalRequestId: APPROVAL, messageId: null,
    channelId: ORIGIN, channel: { label: 'origin' }, threadId: null, actorUserId: null,
    actorAgentId: null, readAt: null, createdAt: new Date(), isAnnouncement: false, ...row,
  }
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    userAlert: {
      count: async () => 1,
      findMany: async ({ select }: { select?: unknown }) =>
        select ? [{ id: alert.id, createdAt: alert.createdAt }] : [alert],
    },
    message: {
      findMany: async (args: unknown) => {
        asked.push(args)
        return cards.map((card) => ({
          id: card.id, metadata: { approvalGate: { approvalId: card.approvalId ?? APPROVAL } },
          rootMessageId: null, threadId: `thread-${card.id}`,
          thread: { channelId: card.channelId, channel: { label: card.label,
            members: card.member ? [{ id: 'membership' }] : [] } },
        }))
      },
    },
  } as unknown as PrismaClient
  const page = await listUserAlerts(prisma, { organizationId: 'org', teamId: 'team', userId: 'reader' })
  return { asked, record: page.data[0]! }
}

test('the row opens the reader\'s own copy of the card before the room it was raised in', async () => {
  const { asked, record } = await read({}, [
    { id: 'origin-card', channelId: ORIGIN, label: 'origin', member: false },
    { id: 'own-card', channelId: 'assistant', label: 'Assistant', member: true },
    { id: 'other-approval', channelId: 'elsewhere', label: 'x', member: true, approvalId: 'other' },
  ])
  assert.equal(record.channelId, 'assistant')
  assert.equal(record.threadId, 'thread-own-card')
  assert.equal(record.messageId, 'own-card')
  // Only cards in a room of this organisation the reader may open are asked for.
  const where = (asked[0] as { where: { thread: { channel: Record<string, unknown> } } }).where
  assert.equal(where.thread.channel.organizationId, 'org')
  assert.deepEqual(where.thread.channel.OR, [{ visibility: 'public' }, { members: { some: { userId: 'reader' } } }])
})

test('a paired agent\'s request, which has no room, still opens the card', async () => {
  const { record } = await read({ channelId: null, channel: null }, [
    { id: 'own-card', channelId: 'assistant', label: 'Assistant', member: true },
  ])
  assert.equal(record.channelId, 'assistant')
  assert.equal(record.messageId, 'own-card')
})

test('without a card the reader can open, the row keeps the room it was raised in', async () => {
  const { record } = await read({}, [])
  assert.equal(record.channelId, ORIGIN)
  assert.equal(record.messageId, null)
})
