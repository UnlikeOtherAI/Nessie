import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerAgentModelCatalogRoutes } from '../src/routes/agent-model-catalog.js'

test('an existing agent model picker lists subscriptions exactly once', async () => {
  const agentId = randomUUID(), teamId = randomUUID()
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId }, actionContext: { requestId: randomUUID() },
  })
  let catalogueReads = 0
  const prisma = {
    agent: { findFirst: async () => ({ id: agentId, teamId, systemManaged: false }),
      findUnique: async () => ({ systemManaged: false }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
    scopedSetting: { findMany: async () => [] },
    modelSubscription: { findMany: async () => { catalogueReads += 1; return [] } },
    modelSubscriptionAgentGrant: { findUnique: async () => null },
    user: { findUnique: async () => ({ displayName: 'Reader' }) },
    team: { findFirst: async () => ({ name: 'Selected team' }) },
  } as unknown as PrismaClient
  const app = Fastify()
  registerAgentModelCatalogRoutes(app, { prisma, requireActorContext: () => actor,
    isAgentAccessibleToActor: async () => true,
    config: {} as Parameters<typeof registerAgentModelCatalogRoutes>[1]['config'],
    personDisplays: { invalidateOrganization() {}, resolve: async () => [] },
  })
  try {
    const response = await app.inject({ url: `/api/agents/models?agentId=${agentId}` })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, [])
    assert.equal(catalogueReads, 1)
  } finally { await app.close() }
})
