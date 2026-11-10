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
