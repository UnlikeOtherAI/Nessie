import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { NEWSLETTER_SIGNUP_PUBLIC_PATHS } from '@nessie/schemas'
import Fastify from 'fastify'

import { NEWSLETTER_EMBED_SCRIPT_FILE, registerNewsletterEmbedRoute } from '../src/routes/newsletter-embed.js'

const appWithRoute = () => {
  const app = Fastify({ logger: false })
  const configs = new Map<string, unknown>()
  app.addHook('onRoute', (route) => { configs.set(`${String(route.method)} ${route.url}`, route.config) })
  registerNewsletterEmbedRoute(app)
  return { app, configs }
}

test('the embed script is served as written, to anybody, as cached JavaScript', async () => {
  const { app, configs } = appWithRoute()
  const answer = await app.inject({ method: 'GET', url: NEWSLETTER_SIGNUP_PUBLIC_PATHS.script })
  assert.equal(answer.statusCode, 200)
  assert.equal(answer.headers['content-type'], 'application/javascript; charset=utf-8')
  assert.equal(answer.headers['cache-control'], 'public, max-age=3600')
  assert.equal(answer.headers['x-content-type-options'], 'nosniff')
  assert.equal(answer.headers['access-control-allow-origin'], undefined, 'a script tag needs no CORS')
  assert.equal(answer.body, readFileSync(NEWSLETTER_EMBED_SCRIPT_FILE, 'utf8'))
  assert.deepEqual(configs.get(`GET ${NEWSLETTER_SIGNUP_PUBLIC_PATHS.script}`), { public: true },
    'a public route: the global auth hook lets it through without a session')

  const head = await app.inject({ method: 'HEAD', url: NEWSLETTER_SIGNUP_PUBLIC_PATHS.script })
  assert.equal(head.statusCode, 200)
  assert.equal(head.headers['content-type'], 'application/javascript; charset=utf-8')
  await app.close()
})

test('the path is the one every snippet names', () => {
  assert.equal(NEWSLETTER_SIGNUP_PUBLIC_PATHS.script, '/api/newsletter/embed.js')
})
