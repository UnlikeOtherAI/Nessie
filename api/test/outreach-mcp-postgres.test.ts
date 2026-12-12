import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { platformConnectionFixture } from '../../packages/browser-cloud/test/platform-connection-fixture.js'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AgentAccessScope } from '@prisma/client'

import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { outreachWorld, ROOT, type OutreachWorld } from './outreach-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const connect = async (t: test.TestContext, world: OutreachWorld, scopes: AgentAccessScope[]) => {
  const clients = createMcpClientsRuntime({ ...world.deps,
    prisma: platformConnectionFixture(world.prisma, { organizationId: world.seed.organizationId, teamId: world.seed.teamA }),
  }, {
    meta: null, sms: null, stages: commsStagesReaderFor(world.deps),
  })
  clients.outreach = world.services()
  const credentialId = randomUUID()
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => {
    const actor = world.actor()
    return { context: { actorContext: { ...actor,
      actionContext: { ...actor.actionContext, agentCredentialId: credentialId } },
    clients, prisma: world.prisma, scopes } as unknown as McpToolContext }
  } })
  const client = new Client({ name: 'outreach-mcp-verification', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  t.after(async () => { await client.close(); await server.close() })
  return { client, credentialId, call: async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args })
    return { isError: Boolean(result.isError),
      data: JSON.parse((result.content as { text: string }[])[0]!.text) }
  } }
}

databaseTest('MCP edits the templates and batches the UI reads, with scoped Send and exact review', async (t) => {
  const w = await outreachWorld(t)
  const scopes: AgentAccessScope[] = ['clients_read', 'clients_write']
  const mcp = await connect(t, w, scopes)
  w.person('cafe-jana', 'Jana Nováková')
  const list = await w.list('Opening times', ['cafe-jana'])
  const template = await mcp.call('nessie_clients_template_create', { template: {
    name: 'Opening update', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [{ key: 'opening_time', label: 'Opening time', source: 'custom' }],
    variants: [{ channel: 'email', language: 'en', subject: 'Saturday',
      body: 'Hi {{first_name}}, open at {{opening_time}}.' }],
  } })
  assert.equal(template.isError, false, JSON.stringify(template.data))
  const templateId = template.data.template.id
  assert.equal((await w.get(`${ROOT}/templates/${templateId}`)).json().data.template.name, 'Opening update')
  const created = await mcp.call('nessie_clients_outreach_create', { batch: {
    name: 'Hours notice', purpose: 'service', endpointId: w.seed.endpoints.mail.id,
    audience: { kind: 'list', listId: list.id }, templateId, fields: { opening_time: '09:00' },
  } })
  assert.equal(created.isError, false, JSON.stringify(created.data))
  const batchId = created.data.id
  assert.equal((await w.batch(batchId)).fields.opening_time, '09:00')
  let reviewed = await mcp.call('nessie_clients_outreach_transition', { action: 'review', batchId })
  for (let turn = 0; !reviewed.data.preview && turn < 10; turn += 1) {
    reviewed = await mcp.call('nessie_clients_outreach_transition', { action: 'review', batchId })
  }
  assert.equal(reviewed.isError, false, JSON.stringify(reviewed.data))
  assert.ok(reviewed.data.preview)
  assert.ok(JSON.stringify(reviewed.data.preview).includes('09:00'))
  const revision = reviewed.data.batch.revision
  const refused = await mcp.call('nessie_clients_outreach_send', { batchId, expectedRevision: revision })
  assert.deepEqual([refused.isError, refused.data.scope], [true, 'clients_send'])
  assert.equal((await w.batch(batchId)).status, 'draft')
  scopes.push('clients_send')
  const stale = await mcp.call('nessie_clients_outreach_send', { batchId, expectedRevision: revision - 1 })
  assert.equal(stale.isError, true)
  const sent = await mcp.call('nessie_clients_outreach_send', { batchId, expectedRevision: revision })
  assert.equal(sent.isError, false, JSON.stringify(sent.data))
  assert.equal((await w.batch(batchId)).status, sent.data.status)
  const recipients = await mcp.call('nessie_clients_outreach_recipients_list', { batchId })
  assert.equal(recipients.isError, false, JSON.stringify(recipients.data))
  assert.equal(recipients.data.rows.length, 1)
  w.as(w.seed.outsider.id)
  assert.equal((await mcp.call('nessie_clients_outreach_get', { batchId })).isError, true)
  assert.equal((await mcp.call('nessie_clients_template_get', { templateId })).isError, true)
  assert.deepEqual((await mcp.call('nessie_clients_outreach_list')).data.rows, [])
})

databaseTest('MCP service management and the channel form share authority, storage and pause state', async (t) => {
  const w = await outreachWorld(t)
  const scopes: AgentAccessScope[] = ['clients_read', 'clients_write']
  const mcp = await connect(t, w, scopes)
  await w.prisma.cloudBrowserConnection.create({ data: {
    organizationId: w.seed.organizationId, scope: 'team', teamId: w.seed.teamA,
    apiKeyRef: `secret_browserbase_${randomUUID()}`, createdByUserId: w.seed.manager.id,
  } })
  const endpointId = w.seed.endpoints.mail.id
  const channels = await mcp.call('nessie_clients_service_list')
  assert.ok(channels.data.channels.some((row: { id: string }) => row.id === endpointId))
  const serviceId = randomUUID()
  const saved = await mcp.call('nessie_clients_service_write', { action: 'save', endpointId, serviceId, service: {
    name: 'Check opening times', procedure: 'Read the current opening times from the named shop page.',
    fields: [], capability: { kind: 'team_browser', origins: ['https://shop.example.test'] },
    effect: 'read', identity: 'none',
  } })
  assert.equal(saved.isError, false, JSON.stringify(saved.data))
  assert.equal(saved.data.id, serviceId)
  const paused = await mcp.call('nessie_clients_service_write', { action: 'pause', endpointId, serviceId, paused: true })
  assert.equal(paused.isError, false, JSON.stringify(paused.data))
  assert.ok(paused.data.pausedAt)
  assert.ok((await w.prisma.commsEndpointService.findUniqueOrThrow({ where: { id: serviceId } })).pausedAt)
  scopes.splice(scopes.indexOf('clients_write'), 1)
  const readOnly = await mcp.call('nessie_clients_service_write', { action: 'pause', endpointId, serviceId, paused: false })
  assert.deepEqual([readOnly.isError, readOnly.data.scope], [true, 'clients_write'])
  scopes.push('clients_write')
  w.as(w.seed.outsider.id)
  assert.equal((await mcp.call('nessie_clients_service_list', { endpointId })).data.code, 'NOT_FOUND')
  w.as(w.seed.manager.id)
  const removed = await mcp.call('nessie_clients_service_write', { action: 'delete', endpointId, serviceId, remove: true })
  assert.deepEqual(removed.data, { deleted: true })
})
