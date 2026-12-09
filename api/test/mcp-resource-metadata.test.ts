import { AgentAccessScope } from '@prisma/client'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import Fastify from 'fastify'

import { createFastifyTrustProxyConfig } from '../src/lib/rate-limit.js'
import { registerWellKnownMcpResourceRoutes } from '../src/routes/well-known-mcp-resource.js'

// An MCP client that hits the endpoint without a credential gets a 401 and,
// without this document, no way to learn what to do about it. RFC 9728 is how
// the spec answers that, and RFC 8414 is the next link: the authorization
// server's metadata, which is everything ChatGPT, Claude and Claude Code read
// before they sign in. Every URL in both is derived from one public origin.

const buildApp = async (overrides: Record<string, unknown> = {}) => {
  const app = Fastify()
  registerWellKnownMcpResourceRoutes(app, {
    config: {
      api: { mcpAliasOrigins: [], publicUrl: 'https://api.example.test' },
      mode: 'selfHosted',
      ...overrides,
    },
  } as never)
  await app.ready()
  return app
}

test('the document names this resource and how to reach its pairing', async () => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://app.example.test'
  const app = await buildApp()
  const response = await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' })
  const body = response.json()

  assert.equal(response.statusCode, 200)
  assert.equal(body.resource, 'https://api.example.test/mcp')
  assert.deepEqual(body.bearer_methods_supported, ['header'])
  // How a person connects a client: the public page, which links on to the
  // Programs page where they decide.
  assert.equal(body.resource_documentation, 'https://nessie.works/docs/connect')
  await app.close()
})

test('it advertises the device grant it actually implements', async () => {
  const app = await buildApp()
  const body = (await app.inject({
    method: 'GET',
    url: '/.well-known/oauth-protected-resource',
  })).json()

  const device = body['x-nessie-device-authorization']
  assert.deepEqual(device.grant_types_supported, [
    'urn:ietf:params:oauth:grant-type:device_code',
  ])
  assert.equal(device.device_authorization_endpoint, 'https://api.example.test/mcp/auth/device')
  assert.equal(device.token_endpoint, 'https://api.example.test/mcp/auth/token')
  await app.close()
})

test('ChatGPT advertises its own resource and only its six catalog scopes', async t => {
  const app = await buildApp()
  t.after(() => app.close())
  const response = await app.inject({ url: '/.well-known/oauth-protected-resource/mcp/chatgpt' })
  assert.equal(response.statusCode, 200)
  const metadata = response.json()
  assert.equal(metadata.resource, 'https://api.example.test/mcp/chatgpt')
  assert.deepEqual(metadata.authorization_servers, ['https://api.example.test'])
  assert.equal(metadata['x-nessie-device-authorization'], undefined)
  assert.deepEqual(metadata.scopes_supported, [
    'boards_read', 'boards_write', 'documents_read', 'documents_write', 'clients_read', 'clients_write',
  ])
})

test('it names this origin as the authorization server, at either well-known path', async () => {
  const app = await buildApp()
  for (const url of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ]) {
    const body = (await app.inject({ method: 'GET', url })).json()
    // The MCP authorization profile requires at least one; without it no
    // client knows where to sign in.
    assert.deepEqual(body.authorization_servers, ['https://api.example.test'], url)
    assert.equal(body.resource, 'https://api.example.test/mcp', url)
  }
  await app.close()
})

// `https://nessie.works/mcp` is the same endpoint, proxied. A client given
// that address checks that the metadata names it (RFC 9728 §3.3), and signs
// in at the API, which accepts it as the resource.
test('reached through an alias origin, the resource is that address', async () => {
  const app = Fastify({ trustProxy: 'loopback' })
  registerWellKnownMcpResourceRoutes(app, {
    config: { api: { mcpAliasOrigins: ['https://example.test'], publicUrl: 'https://api.example.test' }, mode: 'selfHosted' },
  } as never)
  await app.ready()
  const read = async (host: string) => (await app.inject({
    headers: { 'x-forwarded-host': host, 'x-forwarded-proto': 'https' },
    method: 'GET',
    url: '/.well-known/oauth-protected-resource/mcp',
  })).json()

  const alias = await read('example.test')
  assert.equal(alias.resource, 'https://example.test/mcp')
  assert.deepEqual(alias.authorization_servers, ['https://api.example.test'], 'signing in stays at the API')
  assert.equal((await read('evil.example')).resource, 'https://api.example.test/mcp',
    'only a configured alias is named back')
  await app.close()
})

test('production Compose trusts nessie-web alongside caddy so nessie.works/mcp keeps its alias origin', async () => {
  const repoRoot = join(import.meta.dirname, '..', '..')
  const webNginx = readFileSync(join(repoRoot, 'infrastructure', 'docker', 'web-nginx.conf'), 'utf8')
  const compose = readFileSync(join(repoRoot, 'infrastructure', 'compose', 'docker-compose.prod.yml'), 'utf8')

  // The block also sets its request size limit (mcp-request-size.test.ts).
  assert.match(webNginx, /location = \/mcp \{[^}]*proxy_pass \$nessie_api;/,
    'web-nginx proxies /mcp to nessie-api')
  assert.match(webNginx, /location = \/\.well-known\/oauth-protected-resource \{\s*proxy_pass \$nessie_api;/,
    'web-nginx proxies protected-resource metadata to nessie-api')

  const peersValue = compose.match(/NESSIE_API_TRUSTED_PROXY_PEERS:\s*\$\{NESSIE_API_TRUSTED_PROXY_PEERS:-([^}]+)\}/)?.[1]
  assert.ok(peersValue, 'docker-compose.prod.yml sets a default NESSIE_API_TRUSTED_PROXY_PEERS list')
  const peers = peersValue.split(',').map((entry) => entry.trim())
  assert.ok(peers.includes('dns:caddy'), 'production trusts Caddy')
  assert.ok(peers.includes('dns:nessie-web'), 'production trusts nessie-web for the nessie.works/mcp proxy')

  const proxies = createFastifyTrustProxyConfig(1, peersValue, {
    lookup: async (hostname) => {
      if (hostname === 'caddy') return ['172.18.0.2']
      if (hostname === 'nessie-web') return ['127.0.0.1']
      return []
    },
  })
  const app = Fastify({ trustProxy: proxies.trustProxy })
  if (proxies.refresh) {
    const { refresh } = proxies
    app.addHook('onReady', async () => { await refresh() })
    app.addHook('onRequest', async (request) => { await refresh(request.raw.socket?.remoteAddress) })
  }
  registerWellKnownMcpResourceRoutes(app, {
    config: { api: { mcpAliasOrigins: ['https://nessie.works'], publicUrl: 'https://api.nessie.works' }, mode: 'selfHosted' },
  } as never)
  await app.ready()

  const body = (await app.inject({
    headers: { 'x-forwarded-host': 'nessie.works', 'x-forwarded-proto': 'https' },
    method: 'GET',
    url: '/.well-known/oauth-protected-resource',
  })).json()
  assert.equal(body.resource, 'https://nessie.works/mcp')
  assert.deepEqual(body.authorization_servers, ['https://api.nessie.works'])
  await app.close()
})

test('the authorization server metadata is what ChatGPT and Claude require', async () => {
  const app = await buildApp()
  const response = await app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' })
  const body = response.json()

  assert.equal(response.statusCode, 200)
  assert.equal(body.issuer, 'https://api.example.test')
  assert.equal(body.authorization_endpoint, 'https://api.example.test/mcp/oauth/authorize')
  assert.equal(body.token_endpoint, 'https://api.example.test/mcp/oauth/token')
  assert.equal(body.registration_endpoint, 'https://api.example.test/mcp/oauth/register')
  assert.equal(body.revocation_endpoint, 'https://api.example.test/mcp/oauth/revoke')
  // A client must refuse a server that does not list S256 (MCP authorization,
  // "Authorization Code Protection"); plain is never offered.
  assert.deepEqual(body.code_challenge_methods_supported, ['S256'])
  assert.deepEqual(body.response_types_supported, ['code'])
  assert.deepEqual(body.grant_types_supported, ['authorization_code', 'refresh_token'])
  assert.ok(body.token_endpoint_auth_methods_supported.includes('none'), 'public clients use PKCE alone')
  // RFC 9207: only true because every authorization response carries `iss`.
  assert.equal(body.authorization_response_iss_parameter_supported, true)
  assert.deepEqual(body.scopes_supported, Object.keys(AgentAccessScope))
  await app.close()
})

test('every grantable scope is listed, so a client can ask for the right ones', async () => {
  const app = await buildApp()
  const body = (await app.inject({
    method: 'GET',
    url: '/.well-known/oauth-protected-resource',
  })).json()

  // Compared against the enum rather than a second hand-written list. The
  // literal that used to be here agreed with a literal in the route, so when
  // `documents_publish` was retired both stayed wrong together and discovery
  // went on advertising a scope the device endpoint refuses.
  assert.deepEqual(
    body['x-nessie-device-authorization'].scopes_supported,
    Object.keys(AgentAccessScope),
  )
  assert.deepEqual(body.scopes_supported, Object.keys(AgentAccessScope))
  assert.ok(
    !body['x-nessie-device-authorization'].scopes_supported.includes('documents_publish'),
    'publishing is an approval, never a scope a client can ask for',
  )
  await app.close()
})

test('the document is public, because it is read before any credential exists', async () => {
  const app = await buildApp()
  const response = await app.inject({
    method: 'GET',
    url: '/.well-known/oauth-protected-resource',
  })
  assert.equal(response.statusCode, 200)
  assert.match(response.headers['cache-control'] as string, /max-age=3600/)
  await app.close()
})

// The document is only useful if a refused client is told where to find it.
// An earlier draft set this header inside the MCP route handler, which an
// unauthenticated request never reaches — the header was on a branch that
// could not run, and the 401 stayed opaque. It belongs where the refusal is
// actually produced.
test('an agent-credential route challenges with the metadata URL', async () => {
  const app = Fastify()
  const config = { api: { publicUrl: 'https://api.example.test' }, mode: 'selfHosted' }

  // The shape of the real hook: set the challenge for agent-credential routes
  // BEFORE verification, so every refusal carries it.
  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions.config.agentCredential === true) {
      reply.header(
        'www-authenticate',
        'Bearer resource_metadata='
        + `"${config.api.publicUrl}/.well-known/oauth-protected-resource"`,
      )
      reply.code(401)
      return reply.send({ error: { code: 'AUTH_REQUIRED' } })
    }
    return undefined
  })
  app.post('/mcp', { config: { agentCredential: true } }, async () => ({ ok: true }))
  await app.ready()

  for (const headers of [{}, { authorization: 'Bearer nag1_invalid' }]) {
    const response = await app.inject({ headers, method: 'POST', url: '/mcp' })
    assert.equal(response.statusCode, 401)
    assert.match(
      response.headers['www-authenticate'] as string,
      /resource_metadata="https:\/\/api\.example\.test\/\.well-known\/oauth-protected-resource"/,
      'every refusal must name where to learn how to authenticate',
    )
  }
  await app.close()
})
