import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { SiteAgentChatInputSchema, SiteAgentActionSchema } from '@nessie/schemas'
import { resolveSiteAgentPilotConfig } from '../src/services/site-agent-pilot-config.js'
import { readSiteAgentScript, registerSiteAgentScriptRoute } from '../src/routes/site-agent-script.js'

test('the pilot uses the deployment admin origin and is disabled without an installation', () => {
  const installationId = randomUUID()
  assert.equal(resolveSiteAgentPilotConfig({ mode: 'hosted', env: {} }), null)
  assert.deepEqual(resolveSiteAgentPilotConfig({ installationId, mode: 'hosted',
    env: { NESSIE_ADMIN_PUBLIC_URL: 'https://app.example.test' } }),
  { installationId, origin: 'https://app.example.test' })
  for (const origin of ['https://app.example.test/path', 'https://user@app.example.test',
    'https://app.example.test/', 'http://app.example.test', 'https://app.example.test?secret=x']) {
    assert.throws(() => resolveSiteAgentPilotConfig({ installationId, mode: 'hosted',
      env: { NESSIE_ADMIN_ORIGIN: origin } }))
  }
  assert.throws(() => resolveSiteAgentPilotConfig({ installationId, mode: 'hosted', env: {} }))
})

test('the turn wire accepts only closed page actions and never a requested payer', () => {
  assert.equal(SiteAgentActionSchema.safeParse({ name: 'fetch', arguments: { url: '/api/documents' } }).success, false)
  assert.equal(SiteAgentActionSchema.safeParse({ name: 'page_click', arguments: {
    ref: 'r1', script: 'anything',
  } }).success, false)
  assert.equal(SiteAgentActionSchema.safeParse({ name: 'help_show', arguments: { mode: 'chat' } }).success, true)
  const valid = { page: { instanceId: randomUUID(), epoch: randomUUID(), routeTemplate: '/admin/agents',
    capabilityFingerprint: 'a'.repeat(64), capabilityStatus: 'ready', capabilities: [],
    title: 'Agents', text: 'New agent', tools: [] }, messages: [{ role: 'user', content: 'Help' }] }
  assert.equal(SiteAgentChatInputSchema.safeParse(valid).success, true)
  assert.equal(SiteAgentChatInputSchema.safeParse({ ...valid, payerTeamId: randomUUID() }).success, false)
})

test('a missing or empty standalone script cannot produce a running empty endpoint', async () => {
  const app = Fastify()
  try {
    assert.throws(() => readSiteAgentScript(fileURLToPath(new URL(`./absent-${randomUUID()}.js`, import.meta.url))),
      { code: 'ENOENT' })
    assert.throws(() => registerSiteAgentScriptRoute(app, Buffer.alloc(0)), /Build @nessie\/site-agent-browser/)
    assert.equal(app.hasRoute({ method: 'GET', url: '/api/site-agent/script.js' }), false)
  } finally { await app.close() }
})
