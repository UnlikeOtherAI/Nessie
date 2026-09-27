import assert from 'node:assert/strict'
import { MessageReactionEventSchema } from '@nessie/schemas'
import { startRoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('scheduled and interactive replies announce work before setup and deliver in the resolved location', async (t) => {
  const started: string[] = []
  const harness = await startRoomHarness({
    onStreamStart: async (runId, prisma) => {
      assert.equal(await prisma.plan.count({ where: { runId } }), 0, 'feedback precedes plan and tool setup')
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'running')
      const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
      if (run.triggerMessageId) {
        const events = await prisma.$queryRaw<Array<{ data: unknown }>>`
          SELECT data FROM thread_stream_events
          WHERE thread_id = ${run.threadId}::uuid AND event_name = 'message.reaction' ORDER BY id DESC LIMIT 1
        `
        const event = MessageReactionEventSchema.parse(events[0]?.data)
        assert.equal(event.mutation?.operation, 'upsert', 'eyes are actionable before stream.start')
        assert.equal(event.mutation?.reaction.messageId, run.triggerMessageId)
        assert.equal(event.mutation?.reaction.emoji, '👀')
      }
      started.push(runId)
    },
  })
  t.after(harness.close)
  const room = await harness.seedRoom(t, ['Owner', 'Colleague'])
  const scheduled = await harness.fire(room, 'Here is a new joke.')
  assert.equal(scheduled.posted.rootMessageId, null)
  assert.match(scheduled.sent, /Writing the requested content as your answer is how you post it there/)
  assert.match(scheduled.sent, /new top-level message/)
  const requests = scheduled.sent.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  assert.ok(requests.some((request) => (request.response_format as { type?: string })?.type === 'json_object'),
    'the actual completion reviewer request enables JSON mode')
  const review = requests.find((request) => (request.response_format as { type?: string })?.type === 'json_object')!
  const reviewMessages = review.messages as Array<{ role: string; content: string }>
  const evidence = JSON.parse(reviewMessages.find((message) => message.role === 'user')!.content)
  assert.equal(evidence.delivery.destination, 'channel', 'the live execution wires its resolved destination into review')
  assert.equal(evidence.delivery.toolRequired, false)
  const reply = await harness.ask(room, {
    asUserId: room.ownerId, question: 'Můžeš mi to vysvětlit?', text: 'Here is the explanation.',
  })
  assert.ok(reply.posted.rootMessageId)
  assert.match(reply.sent, /inside the current message reply thread/)
  assert.deepEqual(started, [scheduled.runId, reply.runId])
  await harness.deliver(reply.runId)
  const events = await harness.prisma.$queryRaw<Array<{ event_name: string }>>`
    SELECT event_name FROM thread_stream_events WHERE data->>'runId' = ${reply.runId} ORDER BY id
  `
  const reactions = await harness.prisma.$queryRaw<Array<{ data: unknown }>>`
    SELECT data FROM thread_stream_events WHERE thread_id = ${room.roomThreadId}::uuid
      AND event_name = 'message.reaction' AND data->>'messageId' = ${reply.posted.rootMessageId} ORDER BY id
  `
  const mutations = reactions.map((event) => MessageReactionEventSchema.parse(event.data).mutation)
  assert.deepEqual(mutations.map((mutation) => mutation?.operation), ['upsert', 'remove'])
  assert.equal(mutations[0]?.reaction.id, mutations[1]?.reaction.id, 'clear removes the exact committed row')
  assert.equal(events.filter((event) => event.event_name === 'stream.start').length, 1)
  assert.equal(events.filter((event) => event.event_name.startsWith('stream.')).at(-1)?.event_name, 'stream.done')
})

for (const outcome of ['failed', 'cancelled'] as const) {
  runDatabaseTest(`${outcome} replies remove their exact working reaction over the live transport`, async (t) => {
    const harness = await startRoomHarness({
      expectedStatus: outcome,
      ...(outcome === 'failed' ? {
        completionReview: '{"needsFollowUp":true,"reason":"The scripted task still needs work."}',
      } : {
        onStreamStart: async (id, prisma) => {
          await prisma.run.update({ where: { id }, data: { cancelRequestedAt: new Date() } })
        },
      }),
    })
    t.after(harness.close)
    const room = await harness.seedRoom(t, ['Owner'])
    const reply = await harness.ask(room, {
      asUserId: room.ownerId, question: 'zkus to znovu pls', text: 'I will check.', replyPlacement: 'channel',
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
    const status = await harness.prisma.runThinkingChunk.findMany({ where: { runId: reply.runId, kind: 'status' } })
    if (outcome === 'failed') {
      assert.ok(status.some((entry) => entry.content === 'checking_completion'))
      assert.ok(status.some((entry) => entry.content === 'continuing'))
    }
  })
}
