import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { organizationPersonNames } from '../src/services/organization-person-names.js'
import { HistoricalPeopleReadError } from '@nessie/team-admin'

const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'external' }) },
  user: { findMany: async () => { assert.fail('No local names fallback is permitted') } },
} as unknown as PrismaClient

for (const uoaIdentity of [undefined,
  { organizationId: 'other', subject: 'viewer', teamId: 'team', tokenVersion: 1 }]) {
  test(`MCP gives an actionable identity refusal for ${uoaIdentity ? 'wrong-org' : 'missing'} proof`, async () => {
    const context = { scopes: ['boards_read'], getTask: async () => {
      await organizationPersonNames(prisma, { organizationId: 'local', viewerUserId: 'viewer', uoaIdentity })(['owner'])
      assert.fail('A refused identity cannot return a ticket')
    } } as unknown as McpToolContext
    const server = buildNessieMcpServer(context)
    const client = new Client({ name: 'identity-regression', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    try {
      await server.connect(service)
      await client.connect(caller)
      const result = await client.callTool({ name: 'nessie_task_get',
        arguments: { taskId: '80000000-0000-4000-8000-000000000001' } })
      assert.equal(result.isError, true)
      assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify({
        code: 'UOA_SESSION_REQUIRED',
        error: 'Sign in with UnlikeOtherAI and reconnect this agent to read ticket people.',
      }, null, 2) }])
    } finally {
      await client.close()
      await server.close()
    }
  })
}

test('MCP reports a sanitized retryable historical-person outage', async () => {
  const context = { scopes: ['boards_read'], getTask: async () => {
    throw new HistoricalPeopleReadError(503)
  } } as unknown as McpToolContext
  const server = buildNessieMcpServer(context)
  const client = new Client({ name: 'identity-outage-regression', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    const result = await client.callTool({ name: 'nessie_task_get',
      arguments: { taskId: '80000000-0000-4000-8000-000000000001' } })
    assert.equal(result.isError, true)
    assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify({
      code: 'UOA_PEOPLE_UNAVAILABLE', error: 'UnlikeOtherAI could not read ticket people. Please retry.',
    }, null, 2) }])
  } finally {
    await client.close()
    await server.close()
  }
})
