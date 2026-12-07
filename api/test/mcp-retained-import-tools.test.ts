import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AgentAccessScope } from '@prisma/client'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'

const id = '11111111-1111-4111-8111-111111111111'

test('actual retained MCP registration checks current scopes and never exposes human or native confirmation', async () => {
  let scopes: AgentAccessScope[] = []
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: {
    scopes, actorContext: { actor: { actorId: id, actorType: 'user' }, actionContext: {}, tenant: { teamId: id } },
  } as unknown as McpToolContext }) })
  const client = new Client({ name: 'retained-import-wire', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(b); await client.connect(a)
    const definitions = nessieMcpTools().filter(tool => tool.name.startsWith('nessie_retained_'))
    assert.equal(definitions.length, 8)
    assert.ok(definitions.every(o => !/approve|verification|proof|confirm|lease/.test(o.name)))
    const call = (name: string, args: Record<string, unknown>) => client.callTool({ name: `nessie_${name}`, arguments: args })
    const read = () => call('retained_import_issuers_list', { executorId: id })
    assert.match(JSON.stringify(await read()), /coding_sessions_read/)
    scopes = ['coding_sessions_execute']
    assert.match(JSON.stringify(await read()), /coding_sessions_read/)
    const request = () => call('retained_issuer_enrollment_request', { offerId: id, requestId: id })
    const first = await request()
    assert.equal(first.isError, true)
    assert.match(JSON.stringify(first), /ADMISSION_REQUIRED/)
    assert.deepEqual(await request(), first, 'retry reaches the real service adapter with the same identity')
    const revoked = await call('retained_import_grant_revoke', { grantId: id })
    assert.match(JSON.stringify(revoked), /ADMISSION_REQUIRED/)
    assert.ok(JSON.stringify(revoked).includes(id))
    scopes = []
    assert.match(JSON.stringify(await request()), /coding_sessions_execute/)
    scopes = ['coding_sessions_read']
    assert.match(JSON.stringify(await read()), /ADMISSION_REQUIRED/)
    assert.match(JSON.stringify(await request()), /coding_sessions_execute/)
    for (const [name, args] of [
      ['retained_import_grant_revoke', { grantId: id }],
      ['retained_issuer_enrollment_revoke', { enrollmentId: id }],
    ] as const) {
      const review = await call(name, args)
      assert.equal(review.isError, true)
      assert.match(JSON.stringify(review), /ADMISSION_REQUIRED/)
      assert.match(JSON.stringify(review), /not_dispatched/)
      assert.doesNotMatch(JSON.stringify(review), /reviewPath|coding_sessions_execute/)
    }
    // There is no synthetic authority or injectable service returning success.
  } finally { await client.close(); await server.close() }
})
