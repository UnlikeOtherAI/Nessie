import assert from 'node:assert/strict'
import { startRoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('scheduled and interactive replies announce work before setup and deliver in the resolved location', async (t) => {
  const started: string[] = []
  const harness = await startRoomHarness({
    onStreamStart: async (runId, prisma) => {
      assert.equal(await prisma.plan.count({ where: { runId } }), 0, 'feedback precedes plan and tool setup')
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'running')
      started.push(runId)
    },
  })
  t.after(harness.close)
  const room = await harness.seedRoom(t, ['Owner', 'Colleague'])
  const scheduled = await harness.fire(room, 'Here is a new joke.')
  assert.equal(scheduled.posted.rootMessageId, null)
  assert.match(scheduled.sent, /automatically posts your final answer/)
  assert.match(scheduled.sent, /new top-level message/)
  const requests = scheduled.sent.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  assert.ok(requests.some((request) => (request.response_format as { type?: string })?.type === 'json_object'),
    'the actual completion reviewer request enables JSON mode')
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
  assert.equal(events.filter((event) => event.event_name === 'stream.start').length, 1)
  assert.equal(events.filter((event) => event.event_name.startsWith('stream.')).at(-1)?.event_name, 'stream.done')
})
