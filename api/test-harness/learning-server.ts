// Isolated loopback route host for the learning audit. No production entry point imports this file.
// Fixture authorization grants one person/agent/team only; the real Memories routes and source gate run unchanged.
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import { AuthorizedActionContextSchema, RecordThoughtRecallOutcomeBodySchema } from '@nessie/schemas'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import { prepareLocalFixtureActor } from '../../worker/test-harness/local-human-authority.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { recallLedgerDbOf, recordRecallOutcome } from '@nessie/memory'

import { registerAgentMemoryRoutes, type AgentMemoryRouteDeps } from '../src/routes/agent-memories.js'

export const startLearningRouteHost = async (input: { prisma: PrismaClient; pool: Pool;
  scope: { organizationId: string; teamId: string; projectId: string; userId: string; agentId: string } }) => {
  const app = Fastify({ logger: false })
  const ownerToken = randomUUID()
  const graderToken = randomUUID()
  const scope = input.scope
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: scope.userId, roles: ['owner'] },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId, projectId: scope.projectId },
    actionContext: { requestId: `learning-api:${randomUUID()}`, effectiveUserId: scope.userId } })
  const admitted = new WeakMap<FastifyRequest, AuthorizedActionContext>()
  app.addHook('onRequest', async request => {
    if (request.headers.authorization === `Bearer ${ownerToken}`) {
      admitted.set(request, await prepareLocalFixtureActor(input.prisma, actor))
    }
  })
  registerAgentMemoryRoutes(app, {
    memories: { prisma: input.prisma, pool: input.pool, client: null, connection: null },
    requireActorContext: (request: FastifyRequest, reply: FastifyReply) => {
      if (request.headers.authorization === `Bearer ${ownerToken}`) return admitted.get(request) ?? null
      reply.code(401).send({ error: 'fixture_authorization_required' })
      return null
    },
    isAgentAccessibleToActor: async (sourceActor: AuthorizedActionContext, agentId: string) =>
      agentId === scope.agentId && isAgentAccessibleToActor(input.prisma, sourceActor, agentId),
    // The disconnected source callback returns before this dependency; using it is a fixture error.
    humanAuthority: undefined,
  } as unknown as AgentMemoryRouteDeps)
  app.put('/api/v1/agents/thoughts/recalls/:id/outcome', async (request, reply) => {
    if (request.headers.authorization !== `Bearer ${graderToken}`) return reply.code(403).send({ error: 'grader_required' })
    const parsed = RecordThoughtRecallOutcomeBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_outcome' })
    const { id } = request.params as { id: string }
    await recordRecallOutcome({ organizationId: scope.organizationId, source: 'verifier', outcome: parsed.data.outcome,
      target: { recallId: id } }, recallLedgerDbOf(input.prisma))
    return { ok: true }
  })
  const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 })
  return { owner: { baseUrl, token: ownerToken }, grader: { baseUrl, token: graderToken }, close: () => app.close() }
}
