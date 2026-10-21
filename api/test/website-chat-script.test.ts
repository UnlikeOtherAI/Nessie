import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import Fastify from 'fastify'

import { readWebsiteChatScript, registerWebsiteChatScriptRoute } from '../src/routes/website-chat-script.js'

/*
 * `GET /api/widget/v1/chat.js`: the built widget loader, public, cacheable,
 * revalidated by its hash, and loadable from any website.
 */

const scriptApp = () => {
  const app = Fastify()
  // The global authentication hook lets exactly the routes marked public through.
  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions.config.public !== true) return reply.code(401).send({ error: { code: 'UNAUTHORIZED' } })
    return undefined
  })
  registerWebsiteChatScriptRoute(app)
  return app
}

test('the built loader is served without a session, cached for an hour and usable cross-site', async () => {
  const app = scriptApp()
  try {
    const script = readWebsiteChatScript()
    const served = await app.inject({ method: 'GET', url: '/api/widget/v1/chat.js' })
    assert.equal(served.statusCode, 200)
    assert.equal(served.headers['content-type'], 'text/javascript; charset=utf-8')
    assert.equal(served.headers['cache-control'], 'public, max-age=3600')
    assert.equal(served.headers['cross-origin-resource-policy'], 'cross-origin')
    assert.equal(served.headers.etag, `"${createHash('sha256').update(script.body).digest('base64url')}"`)
    assert.ok(served.rawPayload.equals(script.body), 'the build, byte for byte')
    assert.ok(served.rawPayload.length > 0)

    const etag = String(served.headers.etag)
    const revalidated = await app.inject({ method: 'GET', url: '/api/widget/v1/chat.js', headers: { 'if-none-match': etag } })
    assert.equal(revalidated.statusCode, 304)
    assert.equal(revalidated.rawPayload.length, 0)
    assert.equal(revalidated.headers.etag, etag)
    const weak = await app.inject({
      method: 'GET', url: '/api/widget/v1/chat.js', headers: { 'if-none-match': `"older", W/${etag}` },
    })
    assert.equal(weak.statusCode, 304, 'a weak or listed tag still matches')
    const changed = await app.inject({ method: 'GET', url: '/api/widget/v1/chat.js', headers: { 'if-none-match': '"older"' } })
    assert.equal(changed.statusCode, 200, 'a browser holding an older build gets the new one')
  } finally {
    await app.close()
  }
})

test('a build without the script fails to start rather than answering 404', () => {
  assert.throws(() => readWebsiteChatScript(path.join(tmpdir(), 'no-such-website-chat', 'chat.js')), /ENOENT/)
})
