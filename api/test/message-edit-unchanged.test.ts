import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { updateMessage } from '../src/services/message-edit.js'

const AUTHOR = '00000000-0000-4000-8000-000000000001'
const OTHER_USER = '00000000-0000-4000-8000-000000000002'
const CARD_ID = '11111111-1111-4111-8111-111111111111'

const makePrisma = (row: {
  content?: string
  editedAt?: Date | null
  metadata?: unknown
  userId?: string
}) => {
  const calls = { findFirst: [] as unknown[], update: [] as unknown[] }
  const existing = {
    basisScopes: [],
    content: row.content ?? 'Hello channel',
    deletedAt: null,
    editedAt: row.editedAt ?? null,
    id: 'message-1',
    metadata: 'metadata' in row ? row.metadata : null,
    reactions: [],
    requiresConfirmation: false,
    role: 'user',
    thread: { channel: { adminOnlyPosting: false } },
    userId: row.userId ?? AUTHOR,
  }
  const prisma = {
    message: {
      findFirst: async (args: { select?: Record<string, boolean> }) => {
        calls.findFirst.push(args)
        if (!args.select) return existing
        return Object.fromEntries(
          Object.keys(args.select).map((key) => [key, (existing as Record<string, unknown>)[key]]),
        )
      },
      update: async (args: { data: { content: string; editedAt: Date } }) => {
        calls.update.push(args)
        return { ...existing, content: args.data.content, editedAt: args.data.editedAt }
      },
    },
  }
  return { calls, prisma: prisma as unknown as PrismaClient }
}

test('saving an unchanged message skips the write and leaves editedAt untouched', async () => {
  const { calls, prisma } = makePrisma({ content: 'Hello channel', editedAt: null })
  const result = await updateMessage(prisma, {
    content: 'Hello channel',
    messageId: 'message-1',
    threadId: 'thread-1',
    userId: AUTHOR,
  })

  assert.equal(result.kind, 'updated')
  if (result.kind !== 'updated') return
  assert.equal(result.unchanged, true)
  assert.equal(result.message.editedAt, null)
  assert.equal(calls.update.length, 0)
})

test('saving an unchanged already-edited message preserves its original editedAt without writing', async () => {
  const originalEditedAt = new Date('2026-12-01T10:00:00.000Z')
  const { calls, prisma } = makePrisma({ content: 'Edited once', editedAt: originalEditedAt })
  const result = await updateMessage(prisma, {
    content: 'Edited once',
    messageId: 'message-1',
    threadId: 'thread-1',
    userId: AUTHOR,
  })

  assert.equal(result.kind, 'updated')
  if (result.kind !== 'updated') return
  assert.equal(result.unchanged, true)
  assert.equal(result.message.editedAt, originalEditedAt)
  assert.equal(calls.update.length, 0)
})

test('saving modified content writes the update and sets editedAt', async () => {
  const { calls, prisma } = makePrisma({ content: 'Hello channel', editedAt: null })
  const result = await updateMessage(prisma, {
    content: 'Hello updated channel',
    messageId: 'message-1',
    threadId: 'thread-1',
    userId: AUTHOR,
  })

  assert.equal(result.kind, 'updated')
  if (result.kind !== 'updated') return
  assert.equal(result.unchanged, undefined)
  assert.equal(result.message.content, 'Hello updated channel')
  assert.ok(result.message.editedAt instanceof Date)
  assert.equal(calls.update.length, 1)
})

test('authorization and immutability checks still run before the unchanged short-circuit', async () => {
  const other = makePrisma({ content: 'Hello channel', userId: OTHER_USER })
  assert.deepEqual(
    await updateMessage(other.prisma, {
      content: 'Hello channel',
      messageId: 'message-1',
      threadId: 'thread-1',
      userId: AUTHOR,
    }),
    { kind: 'forbidden' },
  )

  const immutable = makePrisma({
    content: 'Allow',
    metadata: { agentCardResponse: { actionKey: 'allow', cardId: CARD_ID, schemaVersion: 1 } },
  })
  assert.deepEqual(
    await updateMessage(immutable.prisma, {
      content: 'Allow',
      messageId: 'message-1',
      threadId: 'thread-1',
      userId: AUTHOR,
    }),
    { kind: 'immutable', record: 'card_response' },
  )
})
