import assert from 'node:assert/strict'
import { MessageReactionEventSchema } from '@nessie/schemas'
import { startRoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('failure and cancellation remove working reactions over the live transport', async (t) => {
  let cancelNext = false
  const harness = await startRoomHarness({
    completionReview: '{"needsFollowUp":true,"reason":"The scripted task still needs work."}',
    onStreamStart: async (id, prisma) => {
      if (cancelNext) await prisma.run.update({ where: { id }, data: { cancelRequestedAt: new Date() } })
    },
  })
  t.after(harness.close)
  for (const outcome of ['failed', 'cancelled'] as const) {
    cancelNext = outcome === 'cancelled'
    const room = await harness.seedRoom(t, ['Owner'])
    const reply = await harness.ask(room, {
      expectedStatus: outcome, asUserId: room.ownerId, question: 'zkus to znovu pls', text: 'I will check.', replyPlacement: 'channel',
    })
    const rows = await harness.prisma.$queryRaw<Array<{ data: unknown }>>`
      SELECT data FROM thread_stream_events WHERE thread_id = ${room.roomThreadId}::uuid
        AND event_name = 'message.reaction' AND data->>'messageId' = ${reply.triggerMessageId} ORDER BY id
    `
    const mutations = rows.map(({ data }) => MessageReactionEventSchema.parse(data).mutation)
    assert.deepEqual(mutations.map((mutation) => mutation?.operation), ['upsert', 'remove'])
    assert.equal(mutations[0]?.reaction.id, mutations[1]?.reaction.id)
    assert.equal(await harness.prisma.messageReaction.count({
      where: { messageId: reply.triggerMessageId!, agentId: room.agentId, emoji: '👀' },
    }), 0)
    const status = await harness.prisma.runThinkingChunk.findMany({
      where: { runId: reply.runId, kind: 'status' }, orderBy: { id: 'asc' },
    })
    if (outcome === 'failed') {
      assert.deepEqual(status.map((entry) => entry.content), [
        'checking_completion', 'continuing', 'checking_completion', 'continuing', 'checking_completion',
      ])
    }
  }
})
