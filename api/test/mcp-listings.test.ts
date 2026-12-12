import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import Ajv from 'ajv'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { buildNessieMcpServer } from '../src/mcp/server.js'
import { NESSIE_MCP_SERVER } from '../src/mcp/server-identity.js'

// The directory listings (infrastructure/mcp-listings, submitted by hand per
// docs/mcp-directory-submissions.md) describe the server `initialize` reports.
// Each is checked against the official schema of its format, vendored
// unchanged, and against the limits OpenAI's review applies, so a version
// bump, a renamed tool or an overlong line is caught here and not in a portal.
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const listing = (path: string) => read(`../../infrastructure/mcp-listings/${path}`)

const validator = (schemaFile: string, draft: '07' | '2020') => {
  const ajv = draft === '2020' ? new Ajv2020.default({ strict: false }) : new Ajv.default({ strict: false })
  addFormats.default(ajv)
  return ajv.compile<Record<string, unknown>>(read(`./fixtures/${schemaFile}`))
}

test('the MCP Registry entry is valid and says what the server reports', () => {
  const entry = listing('mcp-registry/server.json')
  const validate = validator('mcp-registry-server.schema.json', '07')
  assert.ok(validate(entry), JSON.stringify(validate.errors))
  assert.equal(entry.name, 'works.nessie/nessie', 'the namespace nessie.works proves')
  assert.equal(entry.version, NESSIE_MCP_SERVER.version)
  assert.equal(entry.title, NESSIE_MCP_SERVER.title)
  assert.equal(entry.description, NESSIE_MCP_SERVER.description)
  assert.equal(entry.websiteUrl, NESSIE_MCP_SERVER.websiteUrl)
  assert.deepEqual(entry.icons, NESSIE_MCP_SERVER.icons)
  assert.deepEqual(entry.remotes, [{ type: 'streamable-http', url: 'https://api.nessie.works/mcp' }])
})

test('the OpenAI plugin package is valid Agent Plugins metadata', () => {
  const plugin = listing('openai-plugin/plugin.json')
  const mcp = listing('openai-plugin/mcp.json')
  const validatePlugin = validator('agent-plugins-plugin.schema.json', '2020')
  const validateMcp = validator('agent-plugins-mcp.schema.json', '2020')
  assert.ok(validatePlugin(plugin), JSON.stringify(validatePlugin.errors))
  // The portable 1.0.0 schema predates the server extension OpenAI requires.
  // Check the entire OpenAI extension, then validate the portable fields.
  assert.deepEqual(Object.keys(mcp.mcpServers), ['nessie'])
  const { extensions, ...server } = mcp.mcpServers.nessie
  assert.deepEqual(extensions, { 'com.openai': { auth: {
    type: 'oauth',
    authorizationUrl: 'https://api.nessie.works/mcp/oauth/authorize',
    tokenUrl: 'https://api.nessie.works/mcp/oauth/token',
    registrationUrl: 'https://api.nessie.works/mcp/oauth/register',
    client: { mode: 'dcr' },
  } } })
  assert.deepEqual(server, { type: 'streamable-http', url: 'https://api.nessie.works/mcp/chatgpt' })
  assert.ok(validateMcp({ ...mcp, mcpServers: { nessie: server } }), JSON.stringify(validateMcp.errors))
})

test('the plugin listing is within the limits OpenAI reviews against', async (t) => {
  const openai = listing('openai-plugin/plugin.json').extensions['com.openai']
  const ui = openai.interface
  assert.ok(ui.displayName.length <= 30)
  assert.ok(ui.shortDescription.length <= 30)
  assert.ok(ui.longDescription.length <= 4000)
  assert.ok(ui.developerName.length <= 80)
  assert.ok(ui.capabilities.length <= 20 && ui.capabilities.every((line: string) => line.length <= 120))
  assert.ok(ui.defaultPrompt.length <= 3 && ui.defaultPrompt.every((line: string) => line.length <= 128))
  for (const key of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) {
    assert.match(ui[key], /^https:\/\//, `${key} is required for MCP review`)
  }
  assert.match(ui.brandColor, /^#[0-9A-F]{6}$/i)

  // Initial MCP review takes exactly five positive and three negative cases,
  // and no credentials or reviewer instructions in the package.
  const cases = openai.review.test_cases
  assert.equal(cases.positive.length, 5)
  assert.equal(cases.negative.length, 3)
  assert.equal(openai.review.test_credentials, undefined)
  assert.equal(openai.review.reviewer_instructions, undefined)

  const server = buildNessieMcpServer({ teams: [], contextIn: async () => assert.fail('Unexpected tool call') },
    undefined, undefined, 'chatgpt')
  const client = new Client({ name: 'listing-review', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  const tools = new Set((await client.listTools()).tools.map(tool => tool.name))
  assert.equal(openai.review.commerce, false)
  assert.ok(!tools.has('nessie_clients_sms_number_purchase'))
  for (const positive of cases.positive) {
    for (const name of positive.tools_triggered.split(',').map((value: string) => value.trim())) {
      assert.ok(tools.has(name), `"${positive.description}" expects ${name}, which is not a tool`)
    }
    assert.ok(positive.expected_behavior.length > 0)
  }
})
