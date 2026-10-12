import assert from 'node:assert/strict'
import { MessageReactionEventSchema } from '@nessie/schemas'
import { threadTokenOf } from '../../src/run/execute/thread-token.js'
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
  // A scheduled fire has no live person to take steers from: its claim stored nobody.
  const scheduledRun = await harness.prisma.run.findUniqueOrThrow({ where: { id: scheduled.runId } })
  assert.equal(scheduledRun.steeringRequesterUserId, null)
  assert.match(scheduled.sent, /Writing the requested content as your answer is how you post it there/)
  assert.match(scheduled.sent, /new top-level message/)
  const requests = scheduled.sent.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  assert.ok(requests.some((request) => (request.response_format as { type?: string })?.type === 'json_object'),
    'the actual completion reviewer request enables JSON mode')
  const review = requests.find((request) => (request.response_format as { type?: string })?.type === 'json_object')!
  const reviewMessages = review.messages as Array<{ role: string; content: string }>
  // Exact protected user instructions also precede utility input. Select the
  // review's structured evidence by its contract, not by its message position.
  const evidence = reviewMessages.filter(message => message.role === 'user').flatMap(message => {
    try { return [JSON.parse(message.content) as { delivery?: { destination: string; toolRequired: boolean } }] }
    catch { return [] }
  }).find(value => value?.delivery)
  assert(evidence?.delivery, 'the reviewer receives structured delivery evidence alongside protected instructions')
  assert.equal(evidence.delivery.destination, 'channel', 'the live execution wires its resolved destination into review')
  assert.equal(evidence.delivery.toolRequired, false)
  const reply = await harness.ask(room, {
    asUserId: room.ownerId, question: 'Můžeš mi to vysvětlit?', text: 'Here is the explanation.',
  })
  assert.ok(reply.posted.rootMessageId)
  // A top-level question in a shared room opens its own thread, named by its token.
  const token = threadTokenOf(reply.posted.rootMessageId)
  assert.ok(reply.sent.includes(`Your answer is posted inside the thread ${token} that opens under the message you were asked in.`))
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
