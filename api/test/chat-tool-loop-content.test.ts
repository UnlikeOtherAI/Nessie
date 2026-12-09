import assert from 'node:assert/strict'
import test from 'node:test'

import type { FastifyReply } from 'fastify'
import type { ModelClient } from '@nessie/runtime'

import { streamModelTurn, type ChatUsageContext } from '../src/services/chat-tool-loop.js'

const sse = (chunks: unknown[]): Response => new Response(
  [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n`), 'data: [DONE]\n'].join(''),
)

const textEvents = async (chunks: unknown[]): Promise<{ hasText: boolean; written: string[] }> => {
  const written: string[] = []
  const reply = { raw: { write: (frame: string) => { written.push(frame) } } } as unknown as FastifyReply
  const modelClient = {
    fetchCompletion: async () => sse(chunks),
    usage: { record: () => undefined },
  } as unknown as ModelClient
  const turn = await streamModelTurn(reply, {
    messages: [{ content: 'hi', role: 'user' }],
    model: 'mistral-small-2603',
    modelClient,
    streams: () => true,
    tools: [],
    usageContext: { actorContext: {
      actionContext: { requestId: 'request-1' },
      actor: { actorId: 'user-1', actorType: 'user', roles: [] },
      tenant: { organizationId: 'org-1' },
    } } as unknown as ChatUsageContext,
  })
  const texts = written.filter((frame) => frame.startsWith('event: text.delta'))
    .map((frame) => (JSON.parse(frame.split('data: ')[1]!) as { content: string }).content)
  return { hasText: turn.hasText, written: texts }
}

test('a Mistral list-valued delta streams its text, never [object Object]', async () => {
  const result = await textEvents([
    { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'plan' }] }] } }] },
    { choices: [{ delta: { content: [{ type: 'text', text: 'Hello' }] } }] },
    { choices: [{ delta: { content: ' there' } }] },
  ])
  assert.deepEqual(result.written, ['Hello', ' there'])
  assert.equal(result.hasText, true)
})

test('a designer turn asks for the model\'s own output capacity and sets no ceiling of its own', async () => {
  const bodies: Array<Record<string, unknown>> = []
  const reply = { raw: { write: () => undefined } } as unknown as FastifyReply
  const modelClient = {
    fetchCompletion: async (body: Record<string, unknown>) => { bodies.push(body); return sse([]) },
    usage: { record: () => undefined },
  } as unknown as ModelClient
  const usage = { actorContext: {
    actionContext: { requestId: 'request-1' },
    actor: { actorId: 'user-1', actorType: 'user', roles: [] },
    tenant: { organizationId: 'org-1' },
  } } as unknown as ChatUsageContext
  const turn = (usageContext: ChatUsageContext) => streamModelTurn(reply, {
    messages: [{ content: 'hi', role: 'user' }], model: 'deepseek-flash', modelClient,
    streams: () => true, tools: [], usageContext,
  })
  await turn({ ...usage, maxOutputTokens: 384_000 })
  await turn(usage)
  // A large tool call is written in full: the published capacity, never a fixed 4,096.
  assert.equal(bodies[0]?.['max_completion_tokens'], 384_000)
  // With none published, the provider applies its own.
  assert.equal('max_completion_tokens' in (bodies[1] ?? {}), false)
})
