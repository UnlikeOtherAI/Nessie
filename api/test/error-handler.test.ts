import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { ToolDescriptorSchema } from '../src/contracts/tools.js'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '../src/services/uoa-org-roster.js'

import { parseApiResponse, parseInput } from '../src/lib/api.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'

const buildTestApp = (logs?: string[]) => {
  const app = Fastify({ logger: logs
    ? { level: 'error', stream: { write: (line: string) => { logs.push(line); return true } } }
    : false })
  registerApiErrorHandler(app)

  // This is the response parse shape still used by routes/tools.ts. A bare
  // schema error here must be classified as a server contract failure.
  app.get('/api/tools', () => {
    ToolDescriptorSchema.array().parse([{ id: 'private-secret', label: 42 }])
  })

  app.get('/response-contract-error', () =>
    parseApiResponse(z.object({ name: z.string() }), {}))

  app.post('/input-validation', async (request, reply) => {
    const body = parseInput(z.object({ name: z.string() }), request.body, reply)
    return body ? { data: body } : reply
  })

  app.get('/bug', () => {
    throw new Error('a token abc123 leaked into this message')
  })

  app.get('/uoa-roster-unavailable', () => {
    throw new UoaRosterUnavailableError('upstream private detail')
  })

  app.get('/uoa-roster-identity', () => {
    throw new UoaRosterIdentityError('upstream identity detail')
  })

  app.get('/fastify-client-error', () => {
    const error = Object.assign(new Error('Unsupported Media Type: application/xml'), {
      statusCode: 415,
      code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE',
    })
    throw error
  })

  // What ~90 route files actually produce when a caller-supplied path segment
  // reaches an `@db.Uuid` column unvalidated: Postgres rejects the cast and
  // Prisma rethrows it as a known request error.
  app.get('/prisma-malformed-uuid', () => {
    throw new Prisma.PrismaClientKnownRequestError(
      'Invalid `prisma.attachment.findUnique()` invocation: inconsistent column data: malformed UUID: "not-a-uuid"',
      { code: 'P2023', clientVersion: '6.19.3' },
    )
  })

  app.get('/prisma-record-not-found', () => {
    throw new Prisma.PrismaClientKnownRequestError(
      'An operation failed because it depends on one or more records that were required but not found. No record was found for an update on id: secret-internal-id-42',
      { code: 'P2025', clientVersion: '6.19.3' },
    )
  })

  return app
}

test('an unwrapped response schema error from a legacy route is a safe logged 500', async () => {
  const logs: string[] = []
  const app = buildTestApp(logs)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/tools' })
    assert.equal(response.statusCode, 500)
    assert.deepEqual(response.json(), {
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    })
    assert.ok(logs.some((line) => line.includes('Unhandled Zod validation error')))
    assert.ok(!logs.some((line) => line.includes('private-secret')))
    assert.ok(!response.body.includes('private-secret'))
  } finally {
    await app.close()
  }
})

test('request validation stays 400 while a server response contract failure is logged as safe 500', async () => {
  const logs: string[] = []
  const app = buildTestApp(logs)
  try {
    const input = await app.inject({ method: 'POST', url: '/input-validation', payload: {} })
    assert.equal(input.statusCode, 400)
    assert.equal(input.json().error.code, 'VALIDATION_ERROR')

    const output = await app.inject({ method: 'GET', url: '/response-contract-error' })
    assert.equal(output.statusCode, 500)
    assert.deepEqual(output.json(), { error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } })
    assert.ok(logs.some(line => line.includes('API response contract failed')))
    assert.ok(!output.body.includes('name'))
  } finally {
    await app.close()
  }
})

test('setErrorHandler never echoes the original message for an unclassified error', async () => {
  const app = buildTestApp()
  try {
    const response = await app.inject({ method: 'GET', url: '/bug' })
    assert.equal(response.statusCode, 500)
    const body = response.json() as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'INTERNAL_ERROR')
    assert.ok(!body.error.message.includes('abc123'))
  } finally {
    await app.close()
  }
})

test('known UOA reader failures map to retryable 503 or denied 403 without exposing upstream details', async () => {
  const app = buildTestApp()
  try {
    const unavailable = await app.inject({ method: 'GET', url: '/uoa-roster-unavailable' })
    assert.equal(unavailable.statusCode, 503)
    assert.equal(unavailable.headers['retry-after'], '5')
    assert.equal(unavailable.json().error.code, 'UOA_DIRECTORY_UNAVAILABLE')
    assert.ok(!unavailable.body.includes('upstream private detail'))

    const denied = await app.inject({ method: 'GET', url: '/uoa-roster-identity' })
    assert.equal(denied.statusCode, 403)
    assert.equal(denied.json().error.code, 'SCOPE_ENTITLEMENT_DENIED')
    assert.ok(!denied.body.includes('upstream identity detail'))
  } finally {
    await app.close()
  }
})

test('setErrorHandler forwards a Fastify client error with its own status and code', async () => {
  const app = buildTestApp()
  try {
    const response = await app.inject({ method: 'GET', url: '/fastify-client-error' })
    assert.equal(response.statusCode, 415)
    const body = response.json() as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
  } finally {
    await app.close()
  }
})

test('setNotFoundHandler emits the canonical NOT_FOUND envelope', async () => {
  const app = buildTestApp()
  try {
    const response = await app.inject({ method: 'GET', url: '/does-not-exist' })
    assert.equal(response.statusCode, 404)
    const body = response.json() as { error: { code: string } }
    assert.equal(body.error.code, 'NOT_FOUND')
  } finally {
    await app.close()
  }
})

test('a Prisma P2023 from a malformed path id answers 400, not 500, and leaks nothing', async () => {
  const app = buildTestApp()
  try {
    const response = await app.inject({ method: 'GET', url: '/prisma-malformed-uuid' })
    assert.equal(response.statusCode, 400)
    const body = response.json() as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'VALIDATION_ERROR')
    // The Prisma message interpolates the rejected value and the model name;
    // neither may reach the caller.
    assert.ok(!body.error.message.includes('not-a-uuid'))
    assert.ok(!body.error.message.includes('attachment'))
  } finally {
    await app.close()
  }
})

test('a Prisma P2025 answers 404, not 500, and leaks nothing', async () => {
  const app = buildTestApp()
  try {
    const response = await app.inject({ method: 'GET', url: '/prisma-record-not-found' })
    assert.equal(response.statusCode, 404)
    const body = response.json() as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'NOT_FOUND')
    assert.ok(!body.error.message.includes('secret-internal-id-42'))
  } finally {
    await app.close()
  }
})
