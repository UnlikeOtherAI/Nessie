import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { z } from 'zod'

import { ListThreadActivityQuerySchema } from '../src/contracts/thread-activity.js'
import { parseInput, parseOutput } from '../src/lib/api.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'

test('accepts the explicit unread thread activity filter', () => {
  assert.deepEqual(ListThreadActivityQuerySchema.parse({ unread: 'true' }), { unread: 'true' })
  assert.deepEqual(ListThreadActivityQuerySchema.parse({ unread: '1' }), { unread: '1' })
  assert.equal(ListThreadActivityQuerySchema.safeParse({ unread: 'false' }).success, false)
})

test('invalid output reaches the global 500 handler while malformed input remains 400', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  const schema = z.object({ unreadTotal: z.number().int().nonnegative() })
  app.get('/output', () => parseOutput(schema, { unreadTotal: 'PRIVATE_INVALID_OUTPUT' }))
  app.post('/input', (request, reply) => parseInput(schema, request.body, reply))
  assert.deepEqual(parseOutput(schema, { unreadTotal: 3 }), { unreadTotal: 3 })
  const invalidOutput = await app.inject({ url: '/output' })
  assert.equal(invalidOutput.statusCode, 500)
  assert.equal(invalidOutput.body.includes('PRIVATE_INVALID_OUTPUT'), false)
  assert.equal(invalidOutput.body.includes('ZodError'), false)
  const invalidInput = await app.inject({ method: 'POST', url: '/input', payload: { unreadTotal: 'bad input' } })
  assert.equal(invalidInput.statusCode, 400)
  assert.equal(invalidInput.json().error.code, 'VALIDATION_ERROR')
})
