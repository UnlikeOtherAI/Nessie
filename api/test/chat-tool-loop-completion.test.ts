import assert from 'node:assert/strict'
import test from 'node:test'
import type { FastifyReply } from 'fastify'
import type { ModelClient } from '@nessie/runtime'
import { streamModelTurn } from '../src/services/chat-tool-loop.js'

const run = (frames: string[]) => {
  const events: string[] = []
  const modelClient = { fetchCompletion: async () => new Response(new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame))
      controller.close()
    },
  })) } as unknown as ModelClient
  const reply = { raw: { write: (value: string) => events.push(value) } } as unknown as FastifyReply
  return { events, result: streamModelTurn(reply, {
    messages: [], model: 'test', modelClient, streams: () => true, tools: [], usageContext: { actorContext: {
      actor: { actorId: 'user', actorType: 'user' }, tenant: { organizationId: 'org' },
      actionContext: { requestId: 'test' },
    }, model: 'test', modelProvider: 'test', systemComponent: 'test', prisma: {} as never,
      ledgerIdentity: null },
  }) }
}
const call = (args: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [
  { index: 0, id: 'call-1', function: { name: 'update', arguments: args } },
] } }] }) + '\n'

test('finish_reason and final non-newline frames complete a supported tool stream', async () => {
  const { events, result } = run([call('{"text":"čau"}'), 'data: {"choices":[{"finish_reason":"tool_calls"}]}'])
  assert.equal((await result).toolCalls[0]?.argsBuffer, '{"text":"čau"}')
  assert.ok(events.some((event) => event.includes('tool_call.done')))
})

test('DONE also completes normal provider streams', async () => {
  assert.equal((await run([call('{}'), 'data: [DONE]']).result).toolCalls.length, 1)
})

test('EOF, truncated arguments and token-limited output cannot authorize tools', async () => {
  for (const frames of [
    [call('{}')],
    [call('{"text":'), 'data: [DONE]\n'],
    [call('{}'), 'data: {"choices":[{"finish_reason":"length"}]}\ndata: [DONE]\n'],
  ]) {
    const { result, events } = run(frames)
    await assert.rejects(result, /did not complete|incomplete tool/)
    assert.ok(!events.some((event) => event.includes('tool_call.done')))
  }
})

test('DONE stops all later frames in the same network chunk', async () => {
  const trailing = 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [
    { index: 1, id: 'injected', function: { name: 'other', arguments: '{}' } },
  ] } }] }) + '\n'
  const { result, events } = run([call('{}') + 'data: [DONE]\n' + trailing])
  assert.deepEqual((await result).toolCalls.map((item) => item.id), ['call-1'])
  assert.ok(!events.some((event) => event.includes('injected')))
})

test('all argument objects validate before any completed tool event', async () => {
  const malformed = 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [
    { index: 1, id: 'second', function: { name: 'other', arguments: '{' } },
  ] } }] }) + '\n'
  const { result, events } = run([call('{}') + malformed + 'data: [DONE]\n'])
  await assert.rejects(result, /incomplete tool arguments/)
  assert.ok(!events.some((event) => event.includes('tool_call.done')))
})
