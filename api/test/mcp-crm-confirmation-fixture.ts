import assert from 'node:assert/strict'
import type test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import type { McpCrmRuntime } from '../src/mcp/clients-crm-runtime.js'

/** Runs canonical service fixtures through the supported public MCP SDK boundary. */
export const connectCrmConfirmationFixture = async (t: test.TestContext, prisma: PrismaClient,
  actor: () => AuthorizedActionContext, crm: Partial<McpCrmRuntime>) => {
  let scopes = ['clients_read', 'clients_write']
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: {
    actorContext: actor(), prisma, scopes, clients: { crm },
  } as unknown as McpToolContext }) })
  const client = new Client({ name: 'canonical-crm-confirmation', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  t.after(async () => { await client.close(); await server.close() })
  return { scopes: (next: string[]) => { scopes = next },
    call: async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name: `nessie_clients_crm_${name}`, arguments: args })
      const payload = JSON.parse((result.content as { text: string }[])[0]!.text)
      assert.equal(result.isError, typeof payload === 'object' && payload !== null && 'error' in payload)
      return payload
    } }
}
