import assert from 'node:assert/strict'
import test from 'node:test'
import type { MessageReaction, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, SseEventSchema, WsEventSchema, type WsScope } from '@nessie/schemas'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { runMessageDeleteTool, runMessageEditTool, type MessageWriteContext } from './agent-messages.js'
import { publishDeletedToolMessage, publishEditedToolMessage, publishToolMessageReaction } from './message-lifecycle.js'

const id = (n: number) => `88000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = new Date('2026-10-16T12:00:00Z')
const target = { id: id(1), threadId: id(2), thread: { channelId: id(3),
  channel: { id: id(3), organizationId: id(4), systemChannelType: null } } }
const reaction: MessageReaction = { id: id(5), messageId: target.id, agentId: id(6), userId: null,
  onBehalfOfUserId: id(7), emoji: '👀', createdAt: at }

const recordingTransport = () => {
  const ws: Array<{ scopes: WsScope[]; message: ReturnType<typeof WsEventSchema.parse> }> = []
  const sse: Array<{ threadId: string; message: ReturnType<typeof SseEventSchema.parse> }> = []
  const transport: Pick<PgRealtimeTransport, 'publishWs' | 'publishSse'> = {
    publishWs: async (scopes, input) => {
      const message = WsEventSchema.parse({ type: 'event', ...input, ts: at.toISOString() })
      ws.push({ scopes, message })
      return message
    },
    publishSse: async (threadId, event, data) => {
      const message = SseEventSchema.parse({ event, data })
      sse.push({ threadId, message })
      return { sequence: sse.length, threadId, event, data: message.data, ts: at.toISOString() }
    },
  }
  return { transport, ws, sse }
}

test('lifecycle events use the target conversation and canonical scopes, carrying no edited body or basis', async () => {
  const f = recordingTransport()
  await publishEditedToolMessage(f.transport, target, at)
  await publishDeletedToolMessage(f.transport, target, at)
  await publishToolMessageReaction(f.transport, target, reaction, 'upsert')
  await publishToolMessageReaction(f.transport, target, reaction, 'remove')
  for (const published of f.ws) {
    assert.deepEqual(published.scopes, [{ kind: 'organization', organizationId: id(4) }, { kind: 'channel', channelId: id(3) }])
    assert.equal('contentPreview' in published.message.data, false)
    assert.equal('basisScopes' in published.message.data, false)
  }
  assert.equal(f.ws[0]!.message.event, 'message.updated')
  assert.deepEqual(f.ws[0]!.message.data, {
    messageId: target.id, threadId: target.threadId, editedAt: at.toISOString(),
  })
  assert.equal(f.ws[1]!.message.event, 'message.deleted')
  assert.deepEqual(f.sse.map((entry) => entry.threadId), [target.threadId, target.threadId])
  assert.equal(f.sse[0]!.message.event, 'message.reaction')
  if (f.sse[0]!.message.event === 'message.reaction') {
    assert.equal(f.sse[0]!.message.data.mutation?.reaction.onBehalfOfUserId, reaction.onBehalfOfUserId)
  }
  const privateTarget = { ...target, thread: { ...target.thread,
    channel: { ...target.thread.channel, systemChannelType: 'personal_assistant' as const } } }
  await publishEditedToolMessage(f.transport, privateTarget, at)
  assert.deepEqual(f.ws.at(-1)!.scopes, [{ kind: 'channel', channelId: target.thread.channelId }])
})

const writeFixture = ({ denied = false, fail = false, failCommit = false } = {}) => {
  const f = recordingTransport()
  let committed = false
  const writes: unknown[] = []
  const lookups: unknown[] = []
  // Projection double: it implements this declared write dependency. Target
  // records above carry exactly the production select; no full message is invented.
  const prisma = {
    message: {
      findFirst: async (args: unknown) => { lookups.push(args); return denied ? null : target },
      update: async (args: unknown) => { if (fail) throw new Error('write failed'); writes.push(args); committed = true },
    },
    $transaction: async <T>(operation: (tx: PrismaClient) => Promise<T>) => {
      const result = await operation(prisma as unknown as PrismaClient)
      if (failCommit) throw new Error('commit failed')
      committed = true
      return result
    },
  }
  const actorContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: id(7), roles: ['member'] },
    tenant: { organizationId: id(4), teamId: id(8) }, actionContext: { requestId: id(9), effectiveUserId: id(7) },
  })
  const context: MessageWriteContext = {
    agentId: reaction.agentId!, prisma: prisma as unknown as PrismaClient, actorContext,
    channel: { id: id(10), organizationId: actorContext.tenant.organizationId, owningTeamId: id(8) },
    run: { principalUserId: id(7) },
    realtimeTransport: { publishWs: async (scopes, event) => {
      assert.equal(committed, true, 'no lifecycle publish precedes its successful write/transaction')
      return f.transport.publishWs(scopes, event)
    } },
  }
  return { ...f, context, lookups, writes }
}

for (const operation of ['edit', 'delete'] as const) {
  const run = (context: MessageWriteContext) => operation === 'edit'
    ? runMessageEditTool(context, { messageId: target.id, content: 'Restricted body must never enter the event' })
    : runMessageDeleteTool(context, { messageId: target.id })
  test(`${operation} publishes only after success and uses the actual target rather than the run channel`, async () => {
    const f = writeFixture()
    await run(f.context)
    assert.equal(f.writes.length, 1)
    assert.equal(f.ws.length, 1)
    assert.ok(JSON.stringify(f.lookups).includes(id(8)), 'selected team is part of the target predicate')
    assert.ok(!JSON.stringify(f.ws).includes('Restricted body'))
    assert.ok(!JSON.stringify(f.ws).includes(f.context.channel.id))
    assert.ok(JSON.stringify(f.ws).includes(target.thread.channelId))
  })
  test(`${operation} publishes nothing on a write failure or denied target`, async () => {
    for (const options of [{ fail: true }, { denied: true }, ...(operation === 'edit' ? [{ failCommit: true }] : [])]) {
      const f = writeFixture(options)
      await assert.rejects(run(f.context))
      assert.deepEqual(f.ws, [])
    }
  })
}
