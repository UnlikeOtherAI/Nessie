import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { ModelClient } from '@nessie/runtime'
import Fastify from 'fastify'

import {
  NEWSLETTER_DEFAULT_STYLE,
  NewsletterDesignerChatRequestSchema,
} from '@nessie/schemas'
import { createSseEventStream } from '../src/routes/sse-stream.js'
import { streamNewsletterDesignerChat } from '../src/services/newsletter-designer.js'

const chatInput = NewsletterDesignerChatRequestSchema.parse({
  document: {
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
    content: [
      { type: 'Heading', props: { id: 'title', align: 'left', level: 'h1', text: 'Hello' } },
      { type: 'Text', props: { id: 'intro', html: '<p>Welcome.</p>' } },
    ],
  },
  messages: [{ role: 'user', content: 'Describe this email.' }],
  previewText: '',
  subject: 'Test email',
})

const modelClient = (failure?: Error): ModelClient => ({
  chatModel: 'test-model',
  fetchCompletion: async () => {
    if (failure) throw failure
    return new Response(
      'data: {"choices":[{"delta":{"content":"A clear subject and short introduction."}}]}\n\n'
        + 'data: [DONE]\n\n',
    )
  },
  usage: { record: () => {} },
} as unknown as ModelClient)

const capture = async (failure?: Error) => {
  const app = Fastify()
  const prisma = new PrismaClient()
  app.post('/stream', async (_request, reply) => {
    await streamNewsletterDesignerChat(
      createSseEventStream(reply, { 'Access-Control-Allow-Origin': 'https://app.test' }),
      chatInput,
      modelClient(failure),
      {
        actorContext: {
          actor: { actorType: 'user', actorId: 'user-test' },
          tenant: { organizationId: 'org-test' },
          actionContext: { requestId: 'request-test' },
        },
        ledgerIdentity: null,
        model: 'test-model',
        modelProvider: 'openai',
        prisma,
        systemComponent: 'newsletter-designer',
      },
    )
    return reply
  })
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const response = await fetch(`${origin}/stream`, {
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    })
    return {
      body: await response.text(),
      headers: Object.fromEntries(response.headers.entries()),
      statusCode: response.status,
    }
  } finally {
    await app.close()
    await prisma.$disconnect()
  }
}

test('Fastify SSE response preserves successful event framing and closes', async () => {
  const response = await capture()
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'text/event-stream')
  assert.equal(response.headers['cache-control'], 'no-cache')
  assert.equal(response.headers.connection, 'keep-alive')
  assert.equal(response.headers['x-accel-buffering'], 'no')
  assert.equal(response.headers['access-control-allow-origin'], 'https://app.test')
  assert.equal(response.body,
    'event: text.delta\ndata: {"content":"A clear subject and short introduction."}\n\n'
    + 'event: done\ndata: {}\n\n')
})

test('Fastify SSE response frames a service failure and closes cleanly', async () => {
  const response = await capture(new Error('model offline'))
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'text/event-stream')
  assert.equal(response.body,
    'event: error\ndata: {"code":"UNAVAILABLE"}\n\n'
    + 'event: done\ndata: {}\n\n')
})
