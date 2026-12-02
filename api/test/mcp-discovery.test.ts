import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import cors from '@fastify/cors'
import Ajv7 from 'ajv'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import Fastify from 'fastify'

import { NESSIE_MCP_SERVER } from '../src/mcp/server-identity.js'
import { createApiCorsOptions } from '../src/lib/server-origin-policy.js'
import { registerMcpDiscoveryRoutes } from '../src/routes/mcp-discovery.js'

// How an agent finds Nessie's MCP server from a domain alone (MCP SEP-2127):
// the AI Catalog names the Server Card, and the card names the endpoint. The
// card is checked against the official schema, vendored unchanged from
// modelcontextprotocol/ext-server-card (schema.json).
const schema = JSON.parse(readFileSync(new URL('./fixtures/mcp-server-card.schema.json', import.meta.url), 'utf8'))

// Trusting one proxy hop, as production does: an alias's requests arrive
// through the public site's proxy with its host forwarded.
const buildApp = async (integrations: Record<string, unknown> = {}, mcpAliasOrigins: string[] = []) => {
  const app = Fastify({ trustProxy: 'loopback' })
  await app.register(cors, createApiCorsOptions({ allowedOrigins: new Set(), mode: 'selfHosted' }))
  registerMcpDiscoveryRoutes(app, {
    config: { api: { mcpAliasOrigins, publicUrl: 'https://api.example.test' }, integrations, mode: 'selfHosted' },
  } as never)
  await app.ready()
  return app
}

test('the AI Catalog names the Server Card of this deployment', async () => {
  const app = await buildApp()
  try {
    const response = await app.inject({ method: 'GET', url: '/.well-known/ai-catalog.json' })
    assert.equal(response.statusCode, 200)
    assert.match(response.headers['content-type'] as string, /^application\/ai-catalog\+json/)
    assert.deepEqual(response.json(), {
      entries: [{
        identifier: 'urn:air:example.test:mcp:nessie',
        type: 'application/mcp-server-card+json',
        url: 'https://api.example.test/mcp/server-card',
      }],
      specVersion: '1.0',
    })
  } finally {
    await app.close()
  }
})

test('the Server Card is valid, and says what the server reports', async () => {
  const app = await buildApp()
  try {
    const response = await app.inject({
      headers: { accept: 'application/mcp-server-card+json' },
      method: 'GET',
      url: '/mcp/server-card',
    })
    assert.equal(response.statusCode, 200)
    assert.match(response.headers['content-type'] as string, /^application\/mcp-server-card\+json/)
    assert.equal(response.headers['cache-control'], 'public, max-age=3600')
    const card = response.json()

    const ajv = new Ajv2020.default({ strict: false })
    addFormats.default(ajv)
    const validate = ajv.compile({ ...schema, $ref: '#/$defs/ServerCard' })
    assert.ok(validate(card), JSON.stringify(validate.errors))

    assert.equal(card.name, 'test.example/nessie', 'the API host without api., reversed')
    assert.equal(card.version, NESSIE_MCP_SERVER.version, 'the version initialize reports')
    assert.deepEqual(card.remotes.map((remote: { type: string; url: string }) => [remote.type, remote.url]),
      [['streamable-http', 'https://api.example.test/mcp']])
    assert.equal(card.tools, undefined, 'tools are read from the live server, never the card')

    const again = await app.inject({
      headers: { 'if-none-match': response.headers.etag as string },
      method: 'GET',
      url: '/mcp/server-card',
    })
    assert.equal(again.statusCode, 304, 'an unchanged card is not sent twice')
  } finally {
    await app.close()
  }
})

test('reached through an alias origin, the card names that address', async () => {
  const app = await buildApp({}, ['https://example.test'])
  const read = (host: string) => app.inject({
    headers: { 'x-forwarded-host': host, 'x-forwarded-proto': 'https' },
    method: 'GET',
    url: '/mcp/server-card',
  })
  try {
    const card = (await read('example.test')).json()
    assert.equal(card.remotes[0].url, 'https://example.test/mcp')
    assert.equal(card.name, 'test.example/nessie', 'the same server, under the same name')
    assert.equal((await read('evil.example')).json().remotes[0].url, 'https://api.example.test/mcp',
      'a host that is not a configured alias is described as the API')
  } finally {
    await app.close()
  }
})

test('a browser client may read the card from any site', async () => {
  const app = await buildApp()
  try {
    const preflight = await app.inject({
      headers: {
        'access-control-request-headers': 'if-none-match',
        'access-control-request-method': 'GET',
        origin: 'https://agent.example.org',
      },
      method: 'OPTIONS',
      url: '/mcp/server-card',
    })
    assert.equal(preflight.statusCode, 204)
    assert.equal(preflight.headers['access-control-allow-origin'], '*')
    assert.match(String(preflight.headers['access-control-allow-headers']), /If-None-Match/)

    const read = await app.inject({
      headers: { origin: 'https://agent.example.org' },
      method: 'GET',
      url: '/mcp/server-card',
    })
    assert.equal(read.headers['access-control-allow-origin'], '*')
    assert.match(String(read.headers['access-control-expose-headers']), /ETag/)
  } finally {
    await app.close()
  }
})

test('Glama’s ownership claim is served only when configured, as its schema describes', async () => {
  const unset = await buildApp()
  try {
    assert.equal((await unset.inject({ method: 'GET', url: '/.well-known/glama.json' })).statusCode, 404,
      'a deployment that has not claimed its listing publishes no claim')
  } finally {
    await unset.close()
  }
  const claim = 'glama_claim_abcdefghijklmnopqrstuvwxyz012345'
  const set = await buildApp({ glamaClaim: claim })
  try {
    const response = await set.inject({ method: 'GET', url: '/.well-known/glama.json' })
    assert.equal(response.statusCode, 200)
    assert.match(response.headers['content-type'] as string, /^application\/json/)
    const body = response.json()
    assert.deepEqual(body, { $schema: 'https://glama.ai/mcp/schemas/connector.json', claim })
    // Glama's own schema, vendored unchanged from glama.ai/mcp/schemas/connector.json.
    const glamaSchema = JSON.parse(readFileSync(new URL('./fixtures/glama-connector.schema.json', import.meta.url), 'utf8'))
    const ajv = new Ajv7.default({ strict: false })
    addFormats.default(ajv)
    const validate = ajv.compile(glamaSchema)
    assert.ok(validate(body), JSON.stringify(validate.errors))
  } finally {
    await set.close()
  }
})

test('OpenAI’s domain challenge is served only when configured, as the bare token', async () => {
  const unset = await buildApp()
  try {
    assert.equal((await unset.inject({ method: 'GET', url: '/.well-known/openai-apps-challenge' })).statusCode, 404)
  } finally {
    await unset.close()
  }
  const set = await buildApp({ openAiAppsChallenge: 'oai-challenge-token-123' })
  try {
    const response = await set.inject({ method: 'GET', url: '/.well-known/openai-apps-challenge' })
    assert.equal(response.statusCode, 200)
    assert.match(response.headers['content-type'] as string, /^text\/plain/)
    assert.equal(response.body, 'oai-challenge-token-123')
  } finally {
    await set.close()
  }
})
