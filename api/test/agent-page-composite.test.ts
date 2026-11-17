import assert from 'node:assert/strict'
import test from 'node:test'
import { Writable } from 'node:stream'
import Fastify from 'fastify'
import { AgentPageSchema, AgentRecordSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerAgentPageRoutes, type AgentPageOperations } from '../src/routes/agent-page.js'
import { AgentPageReadRefusal } from '../src/routes/agent-page-read.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = '74000000-0000-4000-8000-000000000031'
const time = '2026-11-16T23:00:00.000Z'
const record = AgentRecordSchema.parse({ id, name: 'Agent', role: 'assistant', status: 'idle', visibility: 'team',
  lastActivityAt: time, channelIds: [], todosEnabled: true, createdAt: time, updatedAt: time })
const baseline = AgentPageSchema.parse({ record,
  documents: { space: null }, attention: { mailboxSuspended: null, stoppedSchedules: null, failedRuns: 0 },
  status: { agentId: id, status: 'idle', since: time, activeSubAgents: [], lastActivityAt: time },
  availability: { availability: 'offline', reason: 'unconfigured', revision: 0, serverTime: time, validUntil: time },
  publicationStanding: { publishable: false, notPublishableReason: 'not_yours_to_edit', audiences: [],
    listing: null, openVersion: null, origin: null },
  funding: { current: null, version: null, canRevoke: false, options: [] },
  refusals: { mailbox: { status: 404, code: 'NOT_FOUND', message: 'Mailbox not found.' } },
})
const operations = (): AgentPageOperations => ({
  record: async () => record, documents: async () => baseline.documents!, attention: async () => baseline.attention!,
  status: async () => baseline.status!, availability: async () => baseline.availability!,
  publicationStanding: async () => baseline.publicationStanding!, funding: async () => baseline.funding!,
  mailbox: async () => { throw new AgentPageReadRefusal(baseline.refusals!.mailbox!) },
})
const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: id, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: id }, actionContext: { requestId: 'page-composite' } })

test('an optional refusal preserves its endpoint fields without hiding the required record', async () => {
  const app = Fastify()
  const reads = operations()
  const failure = { status: 403, code: 'FORBIDDEN', message: 'Instructions unavailable', details: { reason: 'private' } }
  reads.documents = async () => { throw new AgentPageReadRefusal(failure) }
  registerAgentPageRoutes(app, { requireActorContext: () => actor } as unknown as RouteDeps, reads)
  try {
    const response = await app.inject({ url: `/api/agents/${id}/page` })
    assert.equal(response.statusCode, 200, response.body)
    const page = AgentPageSchema.parse(response.json().data)
    assert.deepEqual(page.record, record)
    assert.deepEqual(page.refusals?.documents, failure)
    assert.deepEqual(page.attention, baseline.attention)
  } finally { await app.close() }
})

test('a required record refusal runs no optional operation', async () => {
  const app = Fastify()
  const reads = operations()
  let optional = 0
  reads.record = async () => {
    throw new AgentPageReadRefusal({ status: 404, code: 'AGENT_NOT_FOUND', message: 'Agent not found' })
  }
  reads.documents = async () => { optional++; return baseline.documents! }
  registerAgentPageRoutes(app, { requireActorContext: () => actor } as unknown as RouteDeps, reads)
  try {
    const response = await app.inject({ url: `/api/agents/${id}/page` })
    assert.equal(response.statusCode, 404)
    assert.deepEqual(response.json(), { error: { code: 'AGENT_NOT_FOUND', message: 'Agent not found' } })
    assert.equal(optional, 0)
  } finally { await app.close() }
})

test('one shared unknown fault gets one global log and fixed refusals for both members', async () => {
  let log = ''
  const stream = new Writable({ write(chunk, _encoding, done) { log += String(chunk); done() } })
  const app = Fastify({ logger: { level: 'error', stream } })
  const reads = operations()
  const fault = new Error('private upstream diagnostics')
  reads.documents = async () => { throw fault }
  reads.funding = async () => { throw fault }
  registerAgentPageRoutes(app, { requireActorContext: () => actor } as unknown as RouteDeps, reads)
  try {
    const response = await app.inject({ url: `/api/agents/${id}/page` })
    assert.equal(response.statusCode, 200, response.body)
    assert.ok(!response.body.includes(fault.message))
    const page = AgentPageSchema.parse(response.json().data)
    const refusal = { status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' }
    assert.deepEqual(page.refusals?.documents, refusal)
    assert.deepEqual(page.refusals?.funding, refusal)
    assert.equal(log.split('Unhandled error in request handler').length - 1, 1)
  } finally { await app.close() }
})
