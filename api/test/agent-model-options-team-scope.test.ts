import assert from 'node:assert/strict'
import test from 'node:test'

import { ModelConfigSchema } from '@nessie/config'

import Fastify from 'fastify'

import { registerAgentRoutes } from '../src/routes/agents.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'

const actorContext = {
  actionContext: { requestId: 'request-1' },
  actor: { actorId: 'user-1', actorType: 'user' },
  tenant: { organizationId: 'organization-1', teamId: 'team-current' },
}

const ledgerResponse = () => new Response(JSON.stringify({
  data: [{
    id: 'gpt-5-mini',
    kind: 'service',
    service: { id: 'ledger-openai', name: 'OpenAI' },
    endpoints: ['chat/completions'],
  }],
}), { status: 200 })

test('an editing agent id resolves its own team, and a foreign agent is not disclosed', async () => {
  const originalFetch = globalThis.fetch
  const originalLedgerPublicUrl = process.env.LEDGER_PUBLIC_URL
  globalThis.fetch = (async () => ledgerResponse()) as typeof fetch
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'
  const reads = { subscriptions: 0, agentReloads: 0, attribution: 0 }
  const seenTeamIds: Array<string | null> = []
  const app = Fastify({ logger: false })
  const prisma = {
    organization: { findUnique: async () => {
      reads.attribution++
      return { externalOrgId: null }
    } },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
    user: { findUnique: async () => ({ displayName: 'Person' }) },
    team: { findFirst: async () => ({ name: 'Agent team' }) },
    modelSubscriptionAgentGrant: { findUnique: async () => null },
    agent: {
      findUnique: async () => {
        reads.agentReloads++
        return { systemManaged: false }
      },
      findFirst: async ({ where }: { where: { id: string } }) => {
        if (where.id === '11111111-1111-4111-8111-111111111111') {
          return { id: where.id, teamId: 'team-agent', systemManaged: false }
        }
        return null
      },
    },
    inferenceModel: { findMany: async () => [] },
    modelSubscription: { findMany: async () => {
      reads.subscriptions++
      return []
    } },
    // The person's own local options are read for the resolved team.
    scopedSetting: {
      findMany: async ({ where }: { where: { OR?: Array<{ scope: string; teamId?: string }> } }) => {
        for (const level of where.OR ?? []) if (level.scope === 'team') seenTeamIds.push(level.teamId ?? null)
        return []
      },
    },
  }
  registerAgentRoutes(app, {
    config: { model: ModelConfigSchema.parse({
      provider: 'openai', apiKey: 'lk_test', baseUrl: 'https://ledger.example/v1/openai',
    }) },
    isAgentAccessibleToActor: async () => true,
    ledgerIdentity: null,
    prisma: prisma as never,
    requireActorContext: () => actorContext as never,
  } as never)

  try {
    const editing = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/models?agentId=11111111-1111-4111-8111-111111111111',
    })
    assert.equal(editing.statusCode, 200, editing.body)
    assert.deepEqual(seenTeamIds, ['team-agent'])

    const foreign = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/models?agentId=22222222-2222-4222-8222-222222222222',
    })
    assert.equal(foreign.statusCode, 404)
    assert.equal(foreign.json().error.code, 'AGENT_NOT_FOUND')
    assert.deepEqual(reads, { subscriptions: 1, agentReloads: 0, attribution: 0 })
  } finally {
    await app.close()
    globalThis.fetch = originalFetch
    if (originalLedgerPublicUrl === undefined) delete process.env.LEDGER_PUBLIC_URL
    else process.env.LEDGER_PUBLIC_URL = originalLedgerPublicUrl
  }
})

test('local model options resolve the same organization, team, and person cascade', async () => {
  const targets: Array<Array<{ scope: string; teamId?: string; userId?: string }>> = []
  const prisma = {
    scopedSetting: {
      findMany: async ({ where }: {
        where: { OR: Array<{ scope: string; teamId?: string; userId?: string }> }
      }) => {
        targets.push(where.OR)
        return []
      },
    },
  }

  const options = await listLocalInferenceModelOptions(prisma as never, {
    organizationId: 'organization-1',
    teamId: 'team-agent',
    userId: 'user-1',
  })

  assert.deepEqual(options, [])
  assert.deepEqual(targets, [[
    { scope: 'organization' },
    { scope: 'team', teamId: 'team-agent' },
    { scope: 'user', userId: 'user-1' },
  ]])
})
