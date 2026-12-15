import assert from 'node:assert/strict'

import type { AgentAccessScope } from '@prisma/client'

import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { createNewsletterRouteContext } from '../src/routes/comms/newsletter-context.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { runKnowledgeInferenceRequestContext } from '../src/services/knowledge-inference-origin.js'
import type { NewsletterWorld } from './newsletter-fixture.js'

/**
 * A newsletter world's API with the real `/mcp` endpoint on a port of its
 * own, and three paired credentials: one with every Clients scope, one with
 * none of them, and one of another team. A first call of each tool checks
 * that the scopeless credential is refused it.
 */
export const connect = async (f: NewsletterWorld) => {
  const { app, deps, options, prisma, seed } = f
  app.addHook('onRequest', (_request, _reply, done) => runKnowledgeInferenceRequestContext(done))
  app.addHook('preHandler', async (request, reply) => {
    if (!request.routeOptions.config.agentCredential) return
    const token = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
    const verified = await verifyAgentAccessCredential(prisma, token)
    if (!verified.ok) return reply.code(401).send({ code: verified.code })
    request.actorContext = verified.actorContext
    request.agentCredential = verified.credential
  })
  const runtime = createMcpClientsRuntime(deps, { meta: null, sms: null, stages: commsStagesReaderFor(deps) })
  const routeContext = createNewsletterRouteContext(deps, options)
  runtime.newsletter = { ...routeContext, secretStore: deps.mcpSecretStore }
  registerMcpEndpointRoutes(app, deps, undefined, runtime)
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const issue = async (scopes: AgentAccessScope[], userId = seed.manager.id, teamId = seed.teamA) => {
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    await prisma.projectMember.createMany({ data: [{ projectId: team.projectId, userId }], skipDuplicates: true })
    return mintAgentAccessCredential(prisma, { organizationId: seed.organizationId, userId, teamId,
      projectId: team.projectId, label: 'Newsletter TCP fixture', scopes })
  }
  const [full, limited, foreign, writer] = await Promise.all([
    issue(['clients_read', 'clients_write', 'clients_send', 'documents_write']),
    issue(['boards_read']),
    issue(['clients_read', 'clients_write', 'clients_send'], seed.outsider.id, seed.teamB),
    issue(['clients_read', 'clients_write']),
  ])
  const requestTool = async (tool: string, args: Record<string, unknown>, credential: typeof full) => {
    const response = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credential.token}`, accept: 'application/json, text/event-stream',
        'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18', connection: 'close',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: tool, arguments: args } }),
      signal: AbortSignal.timeout(15_000),
    })
    const raw = await response.text()
    assert.equal(response.status, 200, raw)
    const data = raw.split('\n').find((line) => line.startsWith('data: '))
    assert.ok(data, raw)
    const result = JSON.parse(data.slice(6)).result
    assert.ok(result?.content?.[0]?.text, raw)
    const payload = JSON.parse(result.content[0].text)
    if (credential === limited || credential === foreign) assert.equal(result.isError, true, raw)
    return payload
  }
  const checked = new Set<string>()
  const callTool = async (tool: string, args: Record<string, unknown> = {}) => {
    if (!checked.has(tool)) {
      const refused = await requestTool(tool, args, limited)
      assert.match(refused.scope ?? '', /^(clients_(read|write|send)|documents_write)$/, JSON.stringify(refused))
      checked.add(tool)
    }
    return requestTool(tool, args, full)
  }
  return {
    callTool,
    call: (tool: string, args?: Record<string, unknown>) => callTool(`nessie_newsletter_${tool}`, args),
    asWriter: (tool: string, args: Record<string, unknown>) =>
      requestTool(`nessie_newsletter_${tool}`, args, writer),
    acrossTeam: (tool: string, args: Record<string, unknown>) =>
      requestTool(`nessie_newsletter_${tool}`, args, foreign),
  }
}
