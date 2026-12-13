import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerExecutorSessionFileRoutes } from '../src/routes/executor-session-files.js'
import type { RouteDeps } from '../src/routes/types.js'

const route = '/api/v1/executors/12345678-1234-4123-8123-123456789012'
  + '/coding-sessions/87654321-1234-4123-8123-123456789012/files'

test('registered production operation/stream routes stay unavailable without signed broker', async () => {
  const app = Fastify()
  // Auth is synthetic here; this proves route composition and refusal, not UOA admission.
  registerExecutorSessionFileRoutes(app, {
    requireActorContext: () => ({}), requireUserActor: () => true,
    prisma: new Proxy({}, { get() { throw new Error('Must not infer authority from a row') } }),
  } as unknown as RouteDeps)
  try {
    const response = await app.inject({ method: 'POST', url: route + '/operations', payload: {
      method: 'attachments.createUploadUrl', commandId: 'upload:retry',
      input: { type: 'file', name: 'small.txt', mimeType: 'text/plain', sizeBytes: 3 },
    } })
    assert.equal(response.statusCode, 503, response.body)
    assert.equal(response.json().error.code, 'T3_SESSION_FILES_UNBOUND')
    for (const method of ['PUT', 'GET', 'HEAD'] as const) {
      const result = await app.inject({ method, url: route + '/resources/' + 'a'.repeat(32),
        ...(method === 'PUT' ? { headers: { 'content-type': 'application/octet-stream' }, payload: 'abc' } : {}) })
      assert.equal(result.statusCode, 503)
    }
    assert.equal((await app.inject({ method: 'GET', url: route + '/resources/' + 'a'.repeat(32)
      + '?path=C%3A%5Cprivate' })).statusCode, 400)
  } finally { await app.close() }
})
