import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { clientsChannelAgentTools } from '../src/mcp/tools/clients-channel-agents.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { createCommsEndpointAgentAccess } from '../src/services/comms/endpoint-agent-access.js'
import { actor } from './comms-fixture.js'
import { metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'

/*
 * The readers release (`NESSIE_CLIENTS_WRITERS` unset, docs/deployment/configuration.md):
 * every reader accepts the Reads only role, and nothing stores one, because the
 * previous build rejects a `read` row. The channel route and the paired-program
 * tool refuse it by name before they read anything.
 */

const ORG = randomUUID()
const TEAM = randomUUID()
const USER = randomUUID()
const ENDPOINT = randomUUID()
const AGENT = randomUUID()

/** A database that must not be reached: the refusal comes first. */
const untouched = new Proxy({}, { get: () => { throw new Error('the refusal reads nothing') } }) as PrismaClient

test('the channel route refuses to store the read role while the writers are held back', async (t) => {
  const app = metaApp()
  t.after(() => app.close())
  registerCustomerCommsEndpointAgentRoutes(app,
    metaRouteDeps({ prisma: untouched, organizationId: ORG, teamId: TEAM }, USER))
  const saved = await app.inject(mutation('PUT', `/api/comms/endpoints/${ENDPOINT}/agents/${AGENT}`, { mode: 'read' }))
  assert.equal(saved.statusCode, 409, saved.body)
  assert.equal(saved.json().error.code, 'ROLE_NOT_AVAILABLE')
})

test('the paired-program tool refuses to store the read role while the writers are held back', async () => {
  const tool = clientsChannelAgentTools().find((entry) => entry.name === 'nessie_clients_channel_agent_set')!
  const context = {
    scopes: ['clients_write'], actorContext: actor(ORG, USER, TEAM),
    clients: { endpointAgents: createCommsEndpointAgentAccess({ prisma: untouched } as never) },
  } as unknown as McpToolContext
  const result = await tool.run(context, { endpointId: ENDPOINT, agentId: AGENT, mode: 'read' }) as
    { code: string; error: string }
  assert.equal(result.code, 'ROLE_NOT_AVAILABLE')
  assert.match(result.error, /Reads only/)
})
