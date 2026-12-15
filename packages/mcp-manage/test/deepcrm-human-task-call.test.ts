import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpTask } from '@nessie/mcp-client'
import type { DeepCrmListCall, DeepCrmMcpIdentityService } from '@nessie/runtime'
import type { McpTransportConfig } from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'

import { createDeepCrmHumanTaskCall } from '../src/deepcrm-human-call.js'

/** A person's read of a DeepCRM Task (a bulk upsert): a human request bound to no tool. */

const MCP_URL = 'https://api.deepcrm.live/mcp'
const uoaIdentity = { subject: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 3,
  assuranceCredentialId: '00000000-0000-4000-8000-000000000001' }

const humanIdentity = () => {
  const signed: Array<DeepCrmListCall & { actor: string; provenance?: unknown }> = []
  const refuse = async (): Promise<Record<string, string>> => { throw new Error('a Task read binds no tool') }
  const identity: DeepCrmMcpIdentityService = {
    agentToolCallHeaders: refuse,
    appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test' }),
    humanToolCallHeaders: refuse,
    listCallHeaders: async (call) => { signed.push(call); return { 'X-Nessie-Context': `human:${call.requestId}` } },
    subjectToolCallHeaders: () => { throw new Error('a Task read is no subject call') },
  }
  return { identity, signed }
}

const task: McpTask = { taskId: 'task-1', status: 'completed', ttl: null, createdAt: 'a', lastUpdatedAt: 'b' }

test('a Task read is signed as the person in the team, with the app key and no tool binding', async () => {
  const { identity, signed } = humanIdentity()
  const sent: Array<{ method: string; taskId: string; transport: McpTransportConfig }> = []
  const calls = createDeepCrmHumanTaskCall({
    viewer: { userId: 'u1', requestId: 'req-1', uoaIdentity },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    connection: { identity, mcpUrl: MCP_URL },
    callTask: async (input) => { sent.push(input); return input.method === 'get' ? task
      : { content: [], structuredContent: { created: 1, updated: 0, failed: [] } } },
  })
  assert.deepEqual(await calls.get('task-1'), task)
  assert.deepEqual((await calls.result('task-1')).structuredContent, { created: 1, updated: 0, failed: [] })
  assert.deepEqual(sent.map(({ method, taskId }) => [method, taskId]), [['get', 'task-1'], ['result', 'task-1']])
  assert.equal(signed.length, 2)
  assert.equal(signed[0]?.actor, 'human')
  assert.equal(signed[0]?.provenance, undefined)
  assert.equal(signed[0]?.audience, MCP_URL)
  assert.deepEqual(signed[0]?.team, { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' })
  assert.equal(signed[0]?.identity.subject, 'uoa-person')
  const headers = (sent[0]?.transport as { headers?: Record<string, string> }).headers ?? {}
  assert.equal(headers.Authorization, 'Bearer dck_test')
  assert.equal(headers['X-Nessie-Context'], 'human:req-1')
})

test('DeepCRM’s refusal keeps its code; a person from another organisation is refused before the network', async () => {
  const { identity } = humanIdentity()
  const refusal = Object.assign(new Error('Task not found'), { code: -32602, data: { code: 'NOT_FOUND' } })
  const calls = createDeepCrmHumanTaskCall({
    viewer: { userId: 'u1', requestId: 'req-1', uoaIdentity },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    connection: { identity, mcpUrl: MCP_URL },
    callTask: async () => { throw new Error('wrapped', { cause: refusal }) },
  })
  await assert.rejects(calls.get('other'), (error: unknown) =>
    error instanceof CustomerProviderError && error.upstreamCode === 'NOT_FOUND')
  assert.throws(() => createDeepCrmHumanTaskCall({
    viewer: { userId: 'u1', requestId: 'req-1', uoaIdentity: { ...uoaIdentity, organizationId: 'elsewhere' } },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    connection: { identity, mcpUrl: MCP_URL },
  }), (error: unknown) => error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED')
})
