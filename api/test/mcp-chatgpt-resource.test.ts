import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { registerWellKnownMcpResourceRoutes } from '../src/routes/well-known-mcp-resource.js'

test('ChatGPT advertises its own resource, workspace permissions and read-only Dev access', async t => {
  const app = Fastify()
  t.after(() => app.close())
  const origin = 'https://api.example.test'
  const config = { api: { publicUrl: origin, rateLimit: {} }, mode: 'selfHosted' } as RouteDeps['config']
  const deps = { config, prisma: {} } as RouteDeps
  registerGlobalAuthHook(app, {
    config, prisma: deps.prisma, rateLimiter: { guard: async () => ({ allowed: true }) } as never,
    authenticateRequest: async (_request, reply) => { reply?.code(401).send(); return null },
  })
  registerMcpEndpointRoutes(app, deps)
  registerWellKnownMcpResourceRoutes(app, deps)
  const url = '/.well-known/oauth-protected-resource/mcp/chatgpt'
  for (const method of ['POST', 'GET', 'DELETE'] as const) {
    const refused = await app.inject({ method, url: '/mcp/chatgpt' })
    assert.equal(refused.statusCode, 401)
    assert.equal(refused.headers['www-authenticate'], `Bearer resource_metadata="${origin}${url}"`)
  }
  const response = await app.inject({ url })
  assert.equal(response.statusCode, 200)
  const metadata = response.json()
  assert.equal(metadata.resource, origin + '/mcp/chatgpt')
  assert.deepEqual(metadata.authorization_servers, [origin])
  assert.equal(metadata['x-nessie-device-authorization'], undefined)
  assert.deepEqual(metadata.scopes_supported, [
    'boards_read', 'boards_write', 'documents_read', 'documents_write', 'clients_read', 'clients_write',
    'coding_sessions_read',
  ])
  const issuer = (await app.inject({ url: '/.well-known/oauth-authorization-server' })).json()
  assert.equal(issuer.registration_endpoint, origin + '/mcp/oauth/register')
  assert.equal(issuer.authorization_endpoint, origin + '/mcp/oauth/authorize')
  assert.equal(issuer.token_endpoint, origin + '/mcp/oauth/token')
})
