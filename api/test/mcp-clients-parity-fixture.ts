import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import type { McpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'

type Seed = { prisma: PrismaClient; actor: AuthorizedActionContext; projectId: string;
  externalOrgId: string; externalTeamId: string }

export const connectClientsMcp = async (
  t: TestContext, { prisma, actor, projectId, externalOrgId, externalTeamId }: Seed,
  clients: Partial<McpClientsRuntime>, registerReadback?: (app: ReturnType<typeof Fastify>, deps: RouteDeps) => void,
) => {
  const userId = actor.actor.actorId
  const assuranceCredentialId = randomUUID()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: assuranceCredentialId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  const subject = `clients-mcp-${userId}`
  const user = await prisma.user.create({ data: { id: userId, uoaSub: subject } })
  const principal = { subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: user.tokenVersion }
  const identity = { ...principal, assuranceCredentialId }
  await prisma.uoaAssuranceCredential.create({ data: { id: assuranceCredentialId, assuranceId: randomUUID(),
    ...principal, ciphertext: 'synthetic', iv: 'synthetic', authTag: 'synthetic',
    expiresAt: new Date(Date.now() + 3600_000) } })
  const authorizeUoa: RouteDeps['authorizeUoa'] = async () => ({ status: 'allowed', role: 'member',
    teamRoles: { [externalTeamId]: 'member' }, externalTeamIds: [externalTeamId] })
  const mint = (scopes: AgentAccessScope[]) => mintAgentAccessCredential(prisma, {
    label: 'Clients MCP fixture', organizationId: actor.tenant.organizationId, projectId,
    teamId: actor.tenant.teamId!, userId, scopes, uoaIdentity: identity,
  }, authorizeUoa)
  const { token } = await mint(['clients_read', 'clients_write'])
  const { token: limitedToken } = await mint(['boards_read'])
  app.get('/health', async () => ({ ok: true }))
  app.addHook('preHandler', async (request) => {
    if (request.url !== '/mcp') return
    const verified = await verifyAgentAccessCredential(prisma, request.headers.authorization?.slice(7) ?? '', authorizeUoa)
    if (verified.ok) {
      request.actorContext = verified.actorContext
      request.agentCredential = verified.credential
    }
  })
  const config = { mode: 'local', api: { publicUrl: '' }, integrations: { deepCrmMcpUrl: '' } }
  const deps = {
    prisma, authorizeUoa, config,
    encryptionKeyRing: 'isolated-clients-mcp-key',
    requireActorContext: () => actor, requireUserActor: () => true,
  } as unknown as RouteDeps
  registerMcpEndpointRoutes(app, deps, undefined, clients as McpClientsRuntime)
  registerReadback?.(app, deps)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  config.api.publicUrl = url
  assert.equal((await fetch(`${url}/health`)).status, 200)
  const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const request = async (bearer: string) => {
      const response = await fetch(`${url}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json',
          accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      assert.equal(response.status, 200, name)
      const raw = await response.text()
      const data = raw.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? raw
      return JSON.parse(data).result
    }
    const noScope = await request(limitedToken)
    assert.equal(noScope.isError, true, name)
    const refusal = JSON.parse(noScope.content[0].text)
    assert.ok(['clients_read', 'clients_write'].includes(refusal.scope), JSON.stringify({ name, refusal }))
    const result = await request(token)
    return JSON.parse(result.content[0].text) as T
  }
  return { call, url }
}
