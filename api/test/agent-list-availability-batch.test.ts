import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { projectAgentLocalInferenceAvailability, projectAgentLocalInferenceAvailabilities } from
  '../src/services/local-inference-availability.js'

test('page availability batches initial agent facts and reader grants, using the single projection', async () => {
  let queries = 0
  const agents = Array.from({ length: 100 }, (_, index) => ({
    id: String(index), localInferenceBindingId: null, ownerUserId: 'reader', provider: null, model: null,
    teamId: 'selected', visibility: 'team' as const, systemManaged: true, agentKind: 'personal_assistant' as const,
    systemSlug: 'personal-assistant',
  }))
  const prisma = {
    $queryRaw: async () => { queries++; return [{}] },
    agent: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        queries++; return agents.find(agent => agent.id === where.id)
      },
      findMany: async ({ where }: { where: { id: { in: string[] }; deletedAt: null } }) => {
        queries++; assert.equal(where.deletedAt, null)
        return agents.filter(agent => where.id.in.includes(agent.id))
      },
    },
    modelSubscriptionAgentGrant: {
      findUnique: async () => { queries++; return null },
      findMany: async ({ where }: { where: { scopeUserId: string; organizationId: string } }) => {
        queries++; assert.equal(where.scopeUserId, 'reader'); assert.equal(where.organizationId, 'org')
        return []
      },
    },
  } as unknown as PrismaClient
  const input = { organizationId: 'org', callerUserId: 'reader', selectedTeamId: 'selected' }
  const expected = await projectAgentLocalInferenceAvailability(prisma, { ...input, agentId: '0' })
  assert.equal(queries, 2)
  for (const size of [1, 25, 100]) {
    queries = 0
    const result = await projectAgentLocalInferenceAvailabilities(prisma, {
      ...input, agentIds: agents.slice(0, size).map(agent => agent.id),
    })
    assert.equal(queries, 2, `${size} rows use two fact queries`)
    assert.equal(Object.keys(result).length, size)
    queries = 0
    await projectAgentLocalInferenceAvailabilities(prisma, {
      ...input, agentIds: agents.slice(0, size).map(agent => agent.id),
      entitledAgents: agents.slice(0, size),
    })
    assert.equal(queries, 1, 'an entitled page reuses its agent facts')
    for (const value of Object.values(result)) {
      assert.equal(value.availability, expected.availability)
      assert.equal(value.reason, expected.reason)
      assert.equal(value.revision, expected.revision)
      assert.equal(value.inference, expected.inference)
    }
  }
})
