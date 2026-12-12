import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { resolveOutboxSendBackDecisions } from './orchestrate-outbox.js'

const AGENT = '00000000-0000-4000-8000-0000000000a1'
const NOTE = '00000000-0000-4000-8000-0000000000d1'

/** The one read the rule makes: which agent prepared the items this note was sent back with. */
const prismaWith = (agentId: string | null) => ({
  outboxItem: { findFirst: async ({ where }: { where: { sentBackMessageId: string } }) =>
    (agentId && where.sentBackMessageId === NOTE ? { request: { agentId } } : null) },
}) as unknown as Pick<PrismaClient, 'outboxItem'>

test('a note sent back from the Outbox wakes the agent that prepared it, in the thread it was written in', async () => {
  const agents = [{ id: AGENT, name: 'Rush Sales' }, { id: '00000000-0000-4000-8000-0000000000a2', name: 'Other' }]
  assert.deepEqual(await resolveOutboxSendBackDecisions(prismaWith(AGENT), { channelAgents: agents as never,
    messageId: NOTE, role: 'user', rootMessageId: '00000000-0000-4000-8000-0000000000c1' }),
  [{ action: 'reply', agentId: AGENT, replyPlacement: 'thread' }])
})

test('anything else is left to the room’s ordinary decision', async () => {
  const agents = [{ id: AGENT, name: 'Rush Sales' }] as never
  const input = { channelAgents: agents, messageId: NOTE, rootMessageId: null }
  assert.equal(await resolveOutboxSendBackDecisions(prismaWith(null), { ...input, role: 'user' }), null,
    'a message that sent nothing back')
  assert.equal(await resolveOutboxSendBackDecisions(prismaWith(AGENT), { ...input, role: 'assistant' }), null,
    'an agent-authored turn engages nobody')
  assert.equal(await resolveOutboxSendBackDecisions(prismaWith(AGENT), { ...input, channelAgents: [] as never,
    role: 'user' }), null, 'an agent no longer bound to the room is not woken')
})
